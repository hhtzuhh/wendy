# Wendy

**A virtual assistant for customer calls, scheduling, and field paperwork.** When a customer calls about kitchen lights, Wendy opens a work order. When the technician calls back, Wendy records what they agree on. On site, the technician can describe a tool, run it on an iPhone, and file the measurements and photos in that same case.

![Three screens from the iPhone demo. Gemini generates a four-corner survey tool, ARKit outlines a sink, and the saved case shows its dimensions and two photos.](docs/images/iphone-site-survey.jpg)

*In the demo, the surface measures 0.13 m². The tool saves the original photo and a second copy with the four measured corners marked.*

## Run the sample workspace

Install Node.js **22.9 or later** and npm. From the root of this repository, run:

```sh
cd web
npm ci
npm test
npm start
```

Open the [local workspace](http://127.0.0.1:8788/workspace/). A fresh browser profile starts with eight fictional Manhattan work orders.

1. Open **Cases**, choose a customer, and expand **Work order details** to see the job.
2. Open **My tools → Neighborhood coverage** to see the case locations grouped by neighborhood.
3. Try **My tools → Case widget → Try crew-hours example** to preview a bundled tool. These first three steps work without API credentials.

## Follow a job through Wendy

### 1. Answer the incoming call

<a href="https://www.twilio.com/"><img src="docs/images/powered-by-twilio.png" alt="Powered by Twilio" width="180"></a>

Eric dials Wendy’s business number from his phone. Twilio sends a signed `POST /twilio/voice/incoming` to Wendy. The server verifies the signature and returns TwiML that tells Twilio to ring the employee’s browser. [Webhook implementation](web/server.mjs)

When the employee clicks **Accept with AI**, the browser reads Eric’s live audio through the Twilio Voice SDK’s `call.getRemoteStream()`. Gemini Nano interprets his answers on the employee’s computer, and local Kokoro speaks Wendy’s replies back over the same call. Wendy confirms the neighborhood and callback time, then files Eric’s request for new kitchen lights. [Browser audio](web/client/desk.mjs) · [AI receptionist](web/client/phone-receptionist.mjs)

![Wendy’s filed intake showing Eric’s lighting request, Chelsea location, callback preference, and confirmation in the transcript.](docs/images/filed-intake.png)

To place a real call, configure Twilio, start the local Kokoro speech worker, and open **Call desk → Phone call** in desktop Chrome. [Phone setup](web/README.md#answer-a-real-call-with-the-receptionist) · [Speech worker setup](voice-node/README.md)

### 2. Listen while the technician and customer talk

In **Call desk → Simulation → Technician callback**, select a case and start the recorded two-person call. Wendy listens for the street address, entry instructions, and agreed visit. **Connect Google Calendar** before starting if you want Wendy to create the event. Wendy reads it back from Google before reporting that it was saved.

![The saved site visit for Eric on December 2 from 10 to 11 a.m., next to the map pin for the job and the note about the side entrance.](docs/images/scheduled-visit.png)

The simulation uses bundled audio and an audio-capable Gemini Nano in Chrome. It can be run without a Twilio number. The map uses the job address. Calendar receives the visit details after the account owner connects it. [Calendar and Maps setup](web/README.md#put-a-filed-visit-on-calendar-and-maps)

### 3. Generate a tool on the job

<a href="https://ai.google.dev/gemini-api/docs"><img src="docs/images/gemini-mark.png" width="30" height="30" align="absmiddle" alt="Gemini"></a> **Gemini 4 Hydrogen** generates the survey plan from the technician’s instructions.

Pair **Wendy Measure** using **My tools → Connect iPhone** on the Mac. On the phone, choose **My tools → iPhone tool** and enter a field request:

> Measure a sink by marking its four corners. Calculate the surface area and perimeter, add 10% spare to the perimeter, and save both the original photo and a copy with the corners marked.

Tap **Generate with Gemini**, review the tool, and choose **Add to Dock**. Select the case, start the AR measurement, mark the four corners, and take the photo. Tap **Save to Construction tracking**. Reopen **Cases → Construction tracking** to see the dimensions and both photos. This path requires Firebase AI Logic, App Check, and an ARKit-capable iPhone running iOS 17 or later. [iPhone pairing, signing, and camera setup](ios/README.md)

## Where inference runs

<a href="https://firebase.google.com/docs/ai-logic"><img src="docs/images/firebase-mark.svg" height="32" align="absmiddle" alt="Firebase"></a> **Firebase AI Logic SDK** runs case-field extraction on device and tool generation in the cloud.

![Firebase AI Logic routes customer-data extraction to Gemini Nano on device. The technician’s tool request goes to Gemini in the cloud, the generated tool runs on iPhone with ARKit, and both workflows write to Eric’s case.](docs/images/model-routing.png)

| Task | Runtime and data |
| --- | --- |
| Understand a caller | Chrome’s audio Prompt API uses Gemini Nano locally to transcribe speech. For AI-answered calls, a single audio prompt returns the transcript and proposed intake fields. Local Kokoro synthesizes Wendy’s replies. |
| Extract case fields or ask about a workspace | Firebase AI Logic uses `ONLY_ON_DEVICE`. Wendy checks for an `on_device` response before using the result. |
| Generate the iPhone tool | Firebase AI Logic uses `ONLY_IN_CLOUD` with Gemini 4 Hydrogen by default. The prompt contains the technician’s request and the supported survey capabilities. Wendy validates the returned plan before offering it for installation. |
| Measure and file the result | ARKit measures on the phone. The workspace server stores the work order, dimensions, and photos. A saved AR world map stays on that iPhone. |

The runtime model configuration and generation calls are in [ai.mjs](web/assistant/ai.mjs). Follow [call inference](web/assistant/call-inference.mjs) for on-device extraction, and [the survey tool schema](web/assistant/field-survey.mjs) for the capabilities exposed to the cloud model.

## Setup and verification

| To test | Start here |
| --- | --- |
| Firebase AI Logic, Chrome’s on-device model, and App Check | [Enable Gemini](docs/workspace-guide.md#enable-gemini) |
| Shared workspace over local Wi-Fi | [Mobile listener and pairing](docs/workspace-guide.md#generate-a-field-tool-for-iphone) |
| Live calls, Google integrations, or the local speech worker | [Call desk](web/README.md) · [Kokoro worker](voice-node/README.md) |
| Native host build and simulator tests | [Verify the iPhone host](ios/README.md#verify-the-host) |
| Notes, work-order templates, case widgets, and workspace analysis tools | [Workspace guide](docs/workspace-guide.md) |

The Node server saves workspace data under `~/.local/share/folio-assistant` by default. Set `WORKSPACE_DATA_DIR` to use a separate directory for testing. A workspace link grants edit access to its holder. Keep real workspace links, account credentials, and App Check debug tokens private.

Wendy takes its name from the builder in *Bob the Builder*. The project is licensed under [Apache License 2.0](LICENSE).
