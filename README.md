# Wendy

**A virtual assistant for customer calls, scheduling, and field paperwork.** We think AI assistants will become a routine part of business calls. When a customer and a technician agree on a visit, the technician should be able to keep working with both hands. Wendy listens for the time they settle on, books it in the connected calendar, and puts “use the side entrance” in the work order where the technician will see it on arrival.

The demo follows one job from a real incoming call to a simulated conversation between the technician and customer. On site, the technician asks for a measuring tool on their iPhone and saves its measurements and photos to the same case.

![Three screens from the iPhone demo. Gemini generates a four-corner survey tool, ARKit outlines a sink, and the saved case shows its dimensions and two photos.](web/assistant/iphone-site-survey.jpg)

*In the demo, the surface measures 0.13 m². The tool saves the original photo and a second copy with the four measured corners marked.*

## Try the hosted demo

Enter the password from the private judging instructions, then open the call desk to play the 34-second callback replay and follow the address, entry instructions, and visit time. Choose **Try on-device AI** to process the same audio with Gemini Nano in a compatible desktop Chrome browser. The replay works immediately on devices without the model. [Open the hosted call desk](https://wendy-demo-49421908872.us-east1.run.app/)

Choose **Build a tool with cloud Gemini**, edit the prompt, select **Generate with Gemini**, and add the result to the Dock. Each new browser profile starts with its own sample work orders. To see the recorded mobile result, open **View case and iPhone survey → Construction tracking**. Live phone service, calendar writes, and physical ARKit measurements use the connected setups below. [Open the cloud tool builder](https://wendy-demo-49421908872.us-east1.run.app/workspace/#view=tools&scope=workspace)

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

Eric dials Wendy’s business number from his phone. Twilio sends a signed `POST /twilio/voice/incoming` to Wendy. The server verifies the signature and returns TwiML that tells Twilio to ring the employee’s browser. [Webhook implementation](web/server.mjs)

When the employee clicks **Accept with AI**, the browser reads Eric’s live audio through the Twilio Voice SDK’s `call.getRemoteStream()`. Gemini Nano interprets his answers on the employee’s computer, and local Kokoro speaks Wendy’s replies back over the same call. Wendy confirms the neighborhood and callback time, then files Eric’s request for new kitchen lights. [Browser audio](web/client/desk.mjs) · [AI receptionist](web/client/phone-receptionist.mjs)

![Wendy’s filed intake showing Eric’s lighting request, Chelsea location, callback preference, and confirmation in the transcript.](docs/images/filed-intake.png)

To place a real call, configure Twilio, start the local Kokoro speech worker, and open **Call desk → Phone call** in desktop Chrome. [Phone setup](web/README.md#answer-a-real-call-with-the-receptionist) · [Speech worker setup](voice-node/README.md)

### 2. Listen while the technician and customer talk

In **Call desk → Simulation → Technician callback**, select a case and start the recorded two-person call. Wendy listens for the street address, entry instructions, and agreed visit. **Connect Google Calendar** before starting if you want Wendy to create the event. Wendy reads it back from Google before reporting that it was saved.

![The saved site visit for Eric on December 2 from 10 to 11 a.m., next to the map pin for the job and the note about the side entrance.](docs/images/scheduled-visit.png)

The simulation uses bundled audio and an audio-capable Gemini Nano in Chrome. It can be run without a Twilio number. The map uses the job address. Calendar receives the visit details after the account owner connects it. [Calendar and Maps setup](web/README.md#put-a-filed-visit-on-calendar-and-maps)

### 3. Generate a tool on the job

**Gemini 4 Hydrogen** designs the survey from the technician’s request and a list of capabilities the iPhone app exposes. Wendy validates the plan and builds a JavaScript tool from the supported choices. A JavaScript bridge connects that tool to native ARKit and camera operations. An invented sensor command has no handler on the phone. Once the technician reviews and adds the tool, it runs in the installed app without recompiling or reinstalling it. [Survey plan and validation](web/assistant/field-survey.mjs) · [iPhone bridge](ios/FolioMeasure/MeasureBridge.js)

Pair **Wendy Measure** using **My tools → Connect iPhone** on the Mac. On the phone, choose **My tools → iPhone tool** and enter a field request:

> Measure a sink by marking its four corners. Calculate the surface area and perimeter, add 10% spare to the perimeter, and save both the original photo and a copy with the corners marked.

Tap **Generate with Gemini**, review the tool, and choose **Add to Dock**. Select the case, start the AR measurement, mark the four corners, and take the photo. Tap **Save to Construction tracking**. Reopen **Cases → Construction tracking** to see the dimensions and both photos. This path requires Firebase AI Logic, App Check, and an ARKit-capable iPhone running iOS 17 or later. [iPhone pairing, signing, and camera setup](ios/README.md)

## Where inference runs

Wendy uses the **Firebase AI Logic SDK** to choose where each task runs. Extracting a callback time from a customer’s words is a narrow task that handles private information, so it runs on the technician’s computer. Designing a new tool calls for the cloud model’s planning ability. For the iPhone survey, Wendy sends the technician’s tool request and the supported operations. The customer’s transcript and case history stay out of that prompt.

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
