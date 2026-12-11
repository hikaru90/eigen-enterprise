/**
 * Browser doubles for a module's component specs (contacts on the SDK): the microphone and its
 * recorder, so a spec can drive `<VoiceDictation>` from the UI kit without a real device. Test code
 * only — never imported by a page. Re-exports the core's own doubles, as the kit re-exports its
 * components (README.md).
 */
export { FakeMediaRecorder, installVoiceDoubles } from '$lib/test/voice-doubles'
