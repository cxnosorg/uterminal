export function formatSize(size: number): string {
  if (size < 1024) return Math.round(size) + ' B';
  if (size < 1048576) return (size / 1024).toFixed(1) + ' KB';
  return (size / 1048576).toFixed(1) + ' MB';
}
