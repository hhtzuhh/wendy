import {createHash} from 'node:crypto';
import {Storage} from '@google-cloud/storage';

// Each workspace is one conditional object write. Its private photo objects
// are immutable and become visible only through a committed survey record.
const storage = new Storage();
export function cloudWorkspace(bucketName, token) {
  const bucket = storage.bucket(bucketName);
  const id = createHash('sha256').update(token).digest('hex');
  const root = 'workspaces/' + id + '/';
  const file = bucket.file(root + 'workspace.json');
  let generation = 0;
  const photoFile = (caseId, capture) => {
    const folder = createHash('sha256').update(caseId).digest('hex');
    return bucket.file(root + 'photos/' + folder + '/' + capture.digest + '.json');
  };
  return {
    id,
    async load() {
      try {
        const [metadata] = await file.getMetadata();
        generation = metadata.generation;
        const [bytes] = await bucket.file(file.name, {generation}).download();
        return JSON.parse(bytes.toString());
      } catch (error) {
        if (error.code === 404 && !generation) return null;
        if (error.code === 404) error.code = 412;
        throw error;
      }
    },
    async save(data) {
      await file.save(JSON.stringify(data), {resumable:false, contentType:'application/json',
        preconditionOpts:{ifGenerationMatch:generation}});
    },
    async savePhotos(caseId, capture, photos) {
      try {
        await photoFile(caseId,capture).save(JSON.stringify(photos), {resumable:false,
          contentType:'application/json', preconditionOpts:{ifGenerationMatch:0}});
      } catch (error) { if (error.code !== 412) throw error; }
    },
    async readPhotos(caseId, capture) {
      const [bytes] = await photoFile(caseId,capture).download();
      return JSON.parse(bytes.toString());
    },
    async removePhotos(folder) {
      await Promise.all((folder?.surveys || []).filter(c => c.photos.length)
        .map(capture => photoFile(folder.id,capture).delete({ignoreNotFound:true})));
    },
  };
}
