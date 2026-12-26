import React, {useEffect, useRef, useState} from 'react';
import {LANG_LABEL, TYPE_LABEL, act, readLocal, writeLocal, type ChannelInfo} from './api';

const EXAMPLE: Record<string, string> = {
  space: 'Why Venus spins backwards',
  history: 'How the Dandi March started',
  news: 'India’s new EV policy and what it means for car prices',
  society: 'Why we take reality shows so seriously',
};

const Choice: React.FC<{label: string; value: string; options: [string, string][]; onChange: (v: string) => void}> = ({label, value, options, onChange}) => (
  <fieldset>
    <legend>{label}</legend>
    <div className="seg">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  </fieldset>
);

/** "New video": type, language, an optional topic, and what happens after it is made. */
export const NewVideo: React.FC<{ch: ChannelInfo; onClose: () => void; onStarted: (run: string) => void; onQueued: (message: string) => void}> = ({ch, onClose, onStarted, onQueued}) => {
  const known = (v: string | undefined, list: string[]) => (v && list.includes(v) ? v : list[0]);
  const [type, setType] = useState(known(readLocal('nr.type'), ch.contentTypes));
  const [lang, setLang] = useState(known(readLocal('nr.lang'), ch.languages));
  const [topic, setTopic] = useState('');
  const [after, setAfter] = useState('private');
  const [msg, setMsg] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const submit = async (action: 'new' | 'queue-add') => {
    writeLocal('nr.type', type);
    writeLocal('nr.lang', lang);
    const r = await act({action, channel: ch.id, type, lang, topic: topic.trim() || undefined, skipUpload: after === 'none', autoPublish: after === 'public'});
    if (!r.ok) setMsg(r.message);
    else if (action === 'queue-add') onQueued(r.message);
    else if (r.run) onStarted(r.run);
  };
  const short = topic.trim().length > 0 && topic.trim().length < 4;
  return (
    <dialog ref={dialog} onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()}>
      <form onSubmit={(e) => e.preventDefault()}>
        <h2>New video</h2>
        <Choice label="Type" value={type} options={ch.contentTypes.map((t) => [t, TYPE_LABEL[t] ?? t])} onChange={setType} />
        <Choice label="Language" value={lang} options={ch.languages.map((l) => [l, LANG_LABEL[l] ?? l])} onChange={setLang} />
        <label htmlFor="topic">Topic</label>
        <textarea id="topic" rows={3} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder={`Leave empty to pick one automatically, or type one: ${EXAMPLE[type] ?? ''}`} />
        <Choice
          label="When it is ready"
          value={after}
          options={[
            ['private', 'Upload as private'],
            ['none', 'Don’t upload'],
            ['public', 'Publish at once'],
          ]}
          onChange={setAfter}
        />
        {after === 'public' && <p className="muted">It becomes public without your approval if the quality check passes.</p>}
        {msg && <p className="qa-error">{msg}</p>}
        <div className="actions">
          <button className="primary" disabled={short} onClick={() => submit('queue-add')}>
            Add to queue
          </button>
          <button disabled={short} onClick={() => submit('new')}>
            Start now
          </button>
          <button className="quiet" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
};
