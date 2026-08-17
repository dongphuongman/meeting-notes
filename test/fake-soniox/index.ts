// Điểm nhập của fake Soniox server. Import từ đây trong test.
export { FakeSonioxServer } from './server.js';
export type {
  Scenario,
  ScriptScenario,
  AbruptCloseScenario,
  ErrorScenario,
  SilentScenario,
  FinishScenario,
  CountBytesScenario,
  SequenceScenario,
  ConnectionInfo,
  FakeSonioxOptions,
} from './server.js';
export * from './protocol.js';
