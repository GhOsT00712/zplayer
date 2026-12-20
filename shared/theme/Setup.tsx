import { useEffect, useRef, useState } from 'react';
import './setup.css';

/** A value to type into the Spotify dashboard (same shape as @zplayer/library's SetupValue). */
export interface SetupGuideValue { label: string; value: string }
export interface SetupGuideStep { text: string; values?: SetupGuideValue[]; opensDashboard?: boolean }

/** One value with its copy button; the button says "copied" for a moment after a press. */
function CopyValue({ item, onCopy }: { item: SetupGuideValue; onCopy: (text: string) => Promise<boolean> }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    setState(await onCopy(item.value) ? 'copied' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 2000);
  };
  return <div className="setup-value">
    <span className="setup-label">{item.label}</span>
    <code className="setup-code">{item.value}</code>
    <button type="button" className="text-link setup-copy" aria-label={`Copy ${item.label}`} onClick={() => void copy()}>
      {state === 'copied' ? 'copied' : state === 'failed' ? "couldn't copy" : 'copy'}
    </button>
  </div>;
}

/**
 * The guided Spotify setup: numbered dashboard steps, each value with a copy button, and the button
 * that opens the dashboard on the step that needs it.
 */
export function SetupSteps({ steps, onCopy, onOpenDashboard }: {
  steps: SetupGuideStep[];
  onCopy: (text: string) => Promise<boolean>;
  onOpenDashboard?: () => void;
}) {
  return <ol className="setup-steps" data-no-swipe>
    {steps.map((step, i) => <li key={i}>
      <p>{step.text}</p>
      {step.opensDashboard && onOpenDashboard &&
        <button type="button" className="text-link" onClick={onOpenDashboard}>open the spotify dashboard</button>}
      {step.values?.map(item => <CopyValue key={item.label} item={item} onCopy={onCopy} />)}
    </li>)}
  </ol>;
}

/** A single step shown on its own, such as how one Client ID covers both apps. */
export function SetupNote({ step, onCopy }: { step: SetupGuideStep; onCopy: (text: string) => Promise<boolean> }) {
  return <div className="setup-note" data-no-swipe>
    <p>{step.text}</p>
    {step.values?.map(item => <CopyValue key={item.label} item={item} onCopy={onCopy} />)}
  </div>;
}
