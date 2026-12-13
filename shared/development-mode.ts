export type DevelopmentMode = {
  projectId: string;
  storyboardId: string;
  sceneId?: string;
  developmentStarted: boolean;
  strictOverride?: boolean;
  effectiveMode: 'strict' | 'development';
  readAt: string;
};
