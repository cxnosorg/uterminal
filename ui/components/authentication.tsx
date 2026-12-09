import { useEffect, useState } from 'react';
import type { UTerminalApi } from '../../shared/ipc';
import { Modal } from './modal';
interface Request {
  requestId: string;
  sessionId: string;
  prompt: string;
}
function AuthenticationForm({ request, respond }: { request: Request; respond: (value: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <Modal id="auth-dialog" className="small-dialog" onClose={() => respond('')}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          respond(value);
        }}
      >
        <h2>SSH authentication</h2>
        <p>{request.prompt}</p>
        <input
          type="password"
          autoComplete="off"
          aria-label="Authentication response"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <div className="dialog-actions">
          <button type="button" onClick={() => respond('')}>
            Cancel
          </button>
          <span className="spacer" />
          <button type="submit" className="accent">
            Confirm
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function Authentication({ api }: { api: UTerminalApi }) {
  const [queue, setQueue] = useState<Request[]>([]);
  useEffect(() => {
    const offRequest = api.onAuth((request) =>
      setQueue((items) => (items.some((item) => item.requestId === request.requestId) ? items : [...items, request]))
    );
    const offCancel = api.onAuthCancel((id) => setQueue((items) => items.filter((item) => item.requestId !== id)));
    return () => {
      offRequest();
      offCancel();
    };
  }, [api]);
  const request = queue[0];
  return request ? (
    <AuthenticationForm
      key={request.requestId}
      request={request}
      respond={(value) => {
        api.respondAuth(request.requestId, value);
        setQueue((items) => items.filter((item) => item.requestId !== request.requestId));
      }}
    />
  ) : null;
}
