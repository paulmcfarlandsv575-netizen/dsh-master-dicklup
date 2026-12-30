const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
export const SHELL_TOOL = WIN ? 'pwsh' : 'bash';
export const MEM_SELF_READ = MAC ? '不要自己读 vm_stat 的 free 页（口径不一样，会读成只剩一百多 MB）' : '不要自己读系统的内存数（口径不一样）';
