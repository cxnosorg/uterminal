import type { TelnetLaunch } from '../shared/ipc';

export function validateTelnetLaunch(value: unknown): TelnetLaunch | undefined {
  if (!value || typeof value !== 'object') return;
  const { type, host, port, title, projectId, nodeId } = value as Partial<TelnetLaunch>;
  if (
    type !== 'telnet' ||
    typeof host !== 'string' ||
    !host ||
    host.length > 255 ||
    host.startsWith('-') ||
    /[\s\p{Cc}]/u.test(host)
  ) return;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return;
  if (typeof title !== 'string' || title.length > 255 || /\p{Cc}/u.test(title)) return;
  const validId = (id: unknown) => typeof id === 'string' && /^[a-z\d_-]{1,80}$/i.test(id);
  const identity = validId(projectId) && validId(nodeId) ? { projectId, nodeId } : {};
  return { type, host, port, title: title.trim() || host, ...identity };
}

export function parseConsoleLaunch(argv: string[]): TelnetLaunch | undefined {
  const index = argv.indexOf('--telnet');
  if (index === -1 || !/^\d{1,5}$/.test(argv[index + 2] ?? '')) return;
  const options = argv.slice(index + 3);
  const option = (name: string) => options.find((arg) => arg.startsWith(name))?.slice(name.length);
  return validateTelnetLaunch({
    type: 'telnet',
    host: argv[index + 1],
    port: Number(argv[index + 2]),
    title: option('--title=') ?? '',
    projectId: option('--project-id='),
    nodeId: option('--node-id=')
  });
}
