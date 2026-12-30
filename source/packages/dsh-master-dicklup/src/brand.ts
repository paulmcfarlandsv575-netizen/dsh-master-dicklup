export const BRAND = {
  displayName: '迪乐普总管',
  execDisplayName: '迪乐普执行会话',
  productNameEn: 'Dicklup Master',
  publicPackageName: 'dsh-master-dicklup',
  pluginId: 'dsh-master-dicklup',
  toolPrefix: 'dlp_',
  presetExecRowId: 'dsh-master-dicklup-exec-preset',
  presetMasterRowId: 'dsh-master-dicklup-master-preset',
  presetExecId: 'dsh-master-dicklup-exec',
  presetMasterId: 'dsh-master-dicklup-master',
  stateDirName: 'dsh-master-dicklup',
  projectDotDirName: '.dsh-master-dicklup',
  routePrefix: '/api/dsh-master-dicklup',
} as const

/** The public snapshot always builds and runs as the public edition. */
export type Edition = 'public'
export const EDITION: Edition = 'public'
export const IS_PUBLIC_EDITION = true
