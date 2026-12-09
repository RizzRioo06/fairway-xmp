import { useEffect, useRef, useState } from 'react';
import { Copy } from 'lucide-react';

export default function CopyValue({ text, label, className = 'secondary' }: { text: () => string; label: string; className?: string }) {
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);
  async function copy() {
    const id = ++generation.current; setBusy(true); setMessage(null);
    try {
      await navigator.clipboard.writeText(text());
      if (id === generation.current) setMessage({ error: false, text: 'Copied.' });
    } catch {
      if (id === generation.current) setMessage({ error: true, text: 'Could not copy. Open the value and select its text to copy manually.' });
    } finally { if (id === generation.current) setBusy(false); }
  }
  return <span className="pg-copy-action"><button type="button" className={className} disabled={busy} aria-label={label} onClick={() => void copy()}><Copy size={14} />{label}</button>{message && <span className={message.error ? 'pg-copy-error' : 'pg-copy-success'} role={message.error ? 'alert' : 'status'}>{message.text}</span>}</span>;
}
