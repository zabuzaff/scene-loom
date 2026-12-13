export type GateState =
  | 'not-required'
  | 'pending'
  | 'approved'
  | 'requested'
  | 'accepted'
  | 'stale'
  | 'not-live';

export type SceneGateStatus = {
  mode: 'strict' | 'development';
  rehearsal: GateState;
  foundry: GateState;
  blocked: boolean;
  message?: string;
  checklist?: { draftId: string; revision: number; digest: string };
  assets: {
    assetId: string;
    requestId?: string;
    revisionId?: string;
    stale?: boolean;
  }[];
  readAt: string;
  recorded?: Pick<SceneGateStatus, 'checklist' | 'assets' | 'readAt'>;
};
