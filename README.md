# Wendy

Wendy is a field-service administrative assistant inspired by Wendy from *Bob the Builder*. Ask questions about a workspace on the device, keep source notes, and ask cloud Gemini to write interactive JavaScript tools. The sample workspace includes eight Manhattan service calls with job locations and material prices. Create an empty workspace to use your own notes.

## Run locally

Use Node.js 22.9 or later and npm. From this directory run:

```sh
cd web
npm ci
npm test
npm start
```

Open [the assistant](http://127.0.0.1:8788/workspace/) on this computer. Notes and workspaces run immediately. The optional [call desk](web/README.md) has separate Twilio setup.

## Enable Gemini

1. Register a Firebase web app and enable Firebase AI Logic with the Gemini Developer API. Save the public web configuration as a JSON object in a file outside the submission. Include `apiKey`, `authDomain`, `projectId`, `appId`, and `messagingSenderId`.
2. Restart with `FIREBASE_WEB_CONFIG_FILE=/absolute/path/to/firebase.json npm start` from `web/`. The default cloud model is `gemini-4-hydrogen`. Set `FIREBASE_CLOUD_MODEL` to select another supported model.
3. On loopback, submit a tool request and register the browser's App Check debug token in the Firebase console under App Check → Apps → Manage debug tokens. The SDK logs the token in the browser's developer console. Retry the request. The registration is specific to the browser profile and origin. For an HTTPS deployment configure a registered reCAPTCHA v3 provider via `FIREBASE_RECAPTCHA_SITE_KEY`.
4. For **Ask**, use desktop Chrome with the Prompt API enabled and the English on-device model downloaded. See [Firebase's Chrome setup](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started). Ask uses Firebase AI Logic in on-device-only mode and checks the reported inference source. **Generate with Gemini** in **My tools** uses cloud-only mode and sends the request and the workspace data structure. Workspace records are supplied locally to the generated tool when it runs.

## Try the sample

- Open **Cases** and select a work order to inspect its address and material details.
- From **Assistant**, ask “Which neighborhoods have the most work orders?” or open **Neighborhood coverage** in the Dock to see the distribution.
- Use **New workspace** to start blank. Add a note and request another tool, for example a searchable note index. Notes, published tool code and quote selections persist in the Node server's data directory. Chat replies and unpublished previews last for the current page session.
- The workspace URL in the address bar grants edit access. A second browser profile on this computer can open a loopback link. Another device requires the workspace server to be reachable at the same HTTPS origin. The default server binds to loopback.
- Data defaults to `~/.local/share/folio-assistant`. Set `WORKSPACE_DATA_DIR` to choose another private persistent directory. Run one server process per data directory. Generated JavaScript executes in a disposable worker inside a sandboxed frame. The host renders a restricted set of elements, runs tool actions locally, and saves only supported user-initiated workspace changes.

The sample contains fictional call notes. The integrated phone desk can populate a workspace during a live call.

## Generate a field tool for iPhone

To open the full workspace on a new phone, choose **My tools → Connect iPhone** on the Mac. Scan the QR code with iPhone Camera and open Wendy Measure. Both devices now show the same cases and installed tools.

On the paired iPhone, open **My tools → iPhone tool**. Type the field requirement or tap **Four-point site survey** to fill in a request. For example, change the spare length to 15%, then tap **Generate with Gemini**. Review the proposed measurements and tap **Add to Dock**. The cloud model receives the request and defines the measurement mode, units, allowance, photo outputs and instructions. ARKit runs the measurements on the iPhone. Measurements and photos go to the selected work order on your workspace server.

Open the new tool in the iPhone Dock and select the case. In **Start AR measurement**, use **Find four corners** to suggest a rectangular outline in view, or mark the four corners yourself. For a whole cabinet front, choose **Vertical**, lock the plane on a door face and walk from corner to corner around the outside boundary. Wendy reports the width, height and area of that face. Take the photo and choose **Save to Construction tracking** to file the dimensions and pictures in the selected case. Each saved capture adds a dated entry.

For a trusted local Wi-Fi demo, start the same web server with `WENDY_MOBILE_HOST` set to the Mac's Wi-Fi IP and `WENDY_MOBILE_ORIGIN` set to its reachable origin (for example `http://my-mac.local:8790`). The optional mobile listener uses port 8790 unless `WENDY_MOBILE_PORT` is set. The desktop uses the usual loopback URL. Keep the QR private because it grants edit access to this workspace. For cloud generation on a development iPhone, provision a Firebase App Check debug credential for that phone and workspace origin as described in the [iPhone setup](ios/README.md). You can also generate tools in the desktop workspace and open them on the paired phone.

## Run the voice intake demo

For a hands-free callback demo, open **Call desk → Simulation → Technician callback**. Select the lighting case and click **Start simulated callback**. In the 34-second recording, the technician and customer confirm an address, building access instructions and a visit time. The browser transcribes the two audio tracks and extracts the details on-device. The street address opens an inline map. Click **Connect Google Calendar** before starting the callback. Connecting prepares the calendar. Wendy schedules the newly agreed visit when it files the call. If you connect after filing, choose **Save agreed visit to Calendar**. Earlier appointments are available under **Previous visit**. The event includes the address and visit note. Click **Open case** to review the filed callback.

Open **Call desk → Simulation** and choose who answers. **AI answers** uses one Chrome Gemini Nano audio prompt per answer to produce a transcript and proposed work-order updates, and the [local speech worker](voice-node/README.md) to read back questions and dates. It files the completed or partial intake with outstanding items. **Human answers** opens the employee workflow. Pick a short or detailed renovation call to try it. The recordings use the American English af_heart and am_michael voices, synthesized locally with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M). The recordings are fictional English conversations about an apartment renovation on the Upper West Side of Manhattan. Both initial calls give a nearby intersection. **Address follow-up · Manhattan** supplies the demo street address and apartment, 128 West 86th Street, apartment 4B. Click **Extract case fields** to play the conversation and watch the transcript and draft update. The browser detects pauses in continuous audio and queues each segment for Chrome’s local audio Prompt API and Firebase AI Logic on-device extraction. Playback continues while queued segments are processed. Chrome needs an audio-capable local model. **Use complete sample captions (text only)** runs extraction on the supplied transcript. For unscripted audio, select **My own role-play** and click **Extract from microphone**, then **Finish speaking**, or choose an English audio file. Review proper names against the caller.

Review the extracted fields, correct the spelling of the name and location, and click **File call**. Each folder has a stable case ID, a call history, and five work order fields: customer name, work requested, job location, street address, and agreed visit. Choose **Save to this case** in a case widget to show its result below the form under **Saved widget results**. Older cases retain their additional recorded details. Click a field label to confirm a detail on site. Calls missing a name or location can be filed provisionally and completed later. A repeated name and location appends a call to the existing case. Select **Create a separate case** for a different job with the same identity. An unavailable caller ID remains blank. The workspace stores a transcript and extracted fields for each filed call. Open **Call history → Conversation transcript** to read the conversation. A callback follows the original call ID into the same case.

Under **Cases → Work order template**, describe an extra text or numeric field and review the cloud-generated label and question. **Add field to template** saves it in this workspace’s local JSON file. Gemini receives the blank field definitions and your instruction. Human call intake uses the saved template for on-device extraction.

For a live call, open **Call desk → Phone call** in the intended workspace. **Accept** starts a human conversation with on-device notes. **Accept with AI** starts the on-device receptionist. The desk displays three caller digits. Call history retains a masked number, a workspace-specific keyed caller ID and a separate ID for each call. The private key lives in the workspace data directory. Back up this directory to preserve caller IDs. The mask uses the area code for North American numbers and the first three international digits elsewhere.

### Build an analysis tool across work orders

Open **New workspace → Open sample work orders** for eight fictional Manhattan service calls. Open **Neighborhood coverage** or **Cable unit prices** in the Dock to try the included examples offline. To generate your own, under **My tools → Workspace tool** choose **Map cases by area** or **Plot material prices**, edit the request and select **Generate with Gemini**. The preview uses fictional records. **Add to Dock** runs the generated tool against the current workspace. For a customization test, ask for a ranked bar chart of neighborhoods with at least two cases, or change the material and unit in the price request. Edit a case's unit price and reopen the installed tool to see the change.

Cloud generation receives the request and field definitions. The generated JavaScript groups and filters the case records on the device. It can return a bar chart, a dated line chart or a Manhattan neighborhood map. Each sample case has one material, price unit and USD unit price. The line uses the date of the earliest recorded call on each work order as its filing date. Unmapped locations remain listed with their totals. Select a neighborhood in the map legend to highlight it. The offline map uses simplified geometry from the [NYC Department of City Planning's 2020 Neighborhood Tabulation Areas](https://data.cityofnewyork.us/d/9nt8-h7nd). Symbols indicate approximate neighborhood centers.
