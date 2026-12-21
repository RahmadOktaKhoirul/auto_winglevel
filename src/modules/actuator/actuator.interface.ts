export type SideKey = 'L' | 'R';

/** Perintah satu sayap: `dir` +1 = NAIK, -1 = TURUN, 0 = netral. */
export interface SideCmd {
  on: boolean;
  dir: -1 | 0 | 1;
}

export type CmdMap = Record<SideKey, SideCmd>;

export interface ActuatorStates {
  L: SideCmd;
  R: SideCmd;
}
