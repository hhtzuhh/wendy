# Wendy Measure for iPhone

Wendy turns a cloud-generated measurement plan into a native ARKit session. The same app runs two-point lengths and four-corner surface surveys. A surface survey measures each edge, perimeter and area. Plans can request a spare allowance, a saved space and a clean photograph or a clean and marked pair.

## Set up the phone

Use a physical, ARKit-compatible iPhone with iOS 17 or later. Open `ios/FolioMeasure.xcodeproj` in Xcode, select the **FolioMeasure** scheme and your iPhone, choose your development team under **Signing & Capabilities**, then run the app. If the default bundle identifier is unavailable, enter an identifier registered to your team. The installed app appears as **Wendy Measure**.

Start the [Wendy workspace](../README.md) with cloud generation configured and its mobile endpoint reachable from the phone. For local Wi-Fi, both devices must reach the same Mac. The iPhone can open an HTTPS workspace URL or an HTTP workspace on a local hostname ending in `.local` or a private IPv4 address. Allow local network access when prompted. The standard mobile listener uses port 8790. If the app shows **Workspace unavailable**, compare the displayed host and port with the current phone link from the Mac. Use **Retry** after starting the mobile listener, or scan the current QR code to change workspaces.

On the Mac, open **My tools → Connect iPhone**. Scan the QR code with iPhone Camera and open Wendy Measure. This pairs the iPhone with the current workspace, including its existing cases and installed tools. You can do this before creating a tool. On later launches, Wendy Measure returns to the paired workspace. To switch workspaces, scan the other workspace’s code.

### Generate on a development iPhone

An HTTPS deployment uses the standard web provider. Register its domain with reCAPTCHA v3, register the web app for that provider in Firebase App Check and configure the workspace with its site key.

To generate directly from a local Wi-Fi workspace while developing, install the **Debug** configuration and launch it once. Generate a UUID with `uuidgen` and register it as a new per-device token for the workspace’s Firebase **web app** in Firebase Console → App Check → Manage debug tokens. Keep the following JSON file outside the submission. Substitute your workspace server’s `WENDY_MOBILE_ORIGIN`, including its port, and the Firebase web app’s settings. Its `messagingSenderId` is the project number.

```json
{
  "origin": "http://YOUR-MAC.local:8790",
  "appId": "YOUR_FIREBASE_WEB_APP_ID",
  "projectNumber": "YOUR_PROJECT_NUMBER",
  "apiKey": "YOUR_FIREBASE_WEB_API_KEY",
  "debugToken": "YOUR_REGISTERED_DEVICE_UUID"
}
```

Copy the file into the installed app’s data container and relaunch Wendy Measure. In Terminal, substitute the device identifier, installed bundle identifier and private file path:

```sh
xcrun devicectl device copy to --device DEVICE_ID --domain-type appDataContainer \
  --domain-identifier BUNDLE_ID --source /private/path/WendyAppCheck.json \
  --destination 'Library/Application Support/WendyAppCheck.json'
```

The Debug build exchanges the device credential over HTTPS. Only the paired origin’s top-level workspace can request the resulting short-lived App Check token. Revoke the device’s debug token in Firebase when the development session ends. [Firebase App Check for development](https://firebase.google.com/docs/app-check/web/debug-provider)

## Run the demo

1. On the paired iPhone, open **My tools → iPhone tool**. Choose **Four-point site survey** to fill the prompt, or enter your own instructions. For example:

   > Build a tool to measure a countertop. Tap four corners around its edge, measure all four side lengths in meters, and calculate its area and perimeter with 10% spare length. Remember the space for a return visit. Take one clean photo and one copy labeled with the four corners. Save the measurements and photos in Construction tracking.

2. Tap **Generate with Gemini** and review the cloud-generated plan. Tap **Add to Dock**, open the tool from the iPhone Dock and choose the work order. If you created the tool on the Mac, you can also select a work order there and scan its **Open on iPhone** code to launch that tool and case.
3. Tap **Start AR measurement** and allow camera access. Move the phone slightly sideways to help ARKit locate the surface.
   - **Cabinet front:** Choose **Vertical**, aim at a flat door face near the middle and tap **Lock front plane**. Walk along the cabinets as needed and mark the four outside corners in perimeter order using **Add corner**. Use the face of the doors as the reference throughout. Wendy reports the full width, height and face area.
   - **General surface:** If the entire rectangular face fits in view, aim inside it and tap **Find four corners**. Review the highlighted outline and tap **Use these corners**, or mark each corner manually. **Undo** removes the last point. A length-only plan uses two endpoints.
4. Tap **Take photo** and review the measurements and images. A marked photo of a partial cabinet view identifies the corners in the frame and includes a separate diagram of the measured outline. Tap **Save to Construction tracking**. Open **Cases → Construction tracking** on the Mac to review the capture.
5. When the tool saves the space, its AR world map stays on that iPhone. Reopen the same tool and case from the same workspace address and aim at the original surface to relocalize. A new capture adds a new work-order entry.

## Verify the host

From the submission root, a camera-free build check is:

```sh
xcodebuild -project ios/FolioMeasure.xcodeproj -scheme FolioMeasure -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

Select an iPhone simulator and use **Product → Test** for the workspace chooser and QR-link/measurement-bridge tests. The simulator reports that AR measurement needs a physical iPhone. To check the live camera, use a flat rectangle of known dimensions, measure its corners in order, and compare the reported area and labeled image with the object.
