import { Check, ChevronDown, Command, ScanLine } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { VaultController } from './useVault';

export function Brand({ small = false }: { small?: boolean }) {
  return (
    <div className="brand">
      <span className="brand-mark">
        <ScanLine size={small ? 20 : 23} strokeWidth={2.5} />
        <Check size={small ? 11 : 13} strokeWidth={3} className="brand-check" />
      </span>
      <span>
        Intelli<span className="brand-accent">Fill</span>
      </span>
    </div>
  );
}
export function ErrorNotice({ message }: { message?: string }) {
  return message ? (
    <div role="alert" className="notice error">
      {message}
    </div>
  ) : null;
}
export function Empty({
  icon,
  title,
  detail,
  action,
}: {
  icon?: ReactNode;
  title: string;
  detail: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon">{icon}</div>}
      <strong>{title}</strong>
      <p>{detail}</p>
      {action}
    </div>
  );
}
export function Unlock({ vault }: { vault: VaultController }) {
  const [password, setPassword] = useState('');
  const creating = vault.status?.exists === false;
  return (
    <div className="center-screen">
      <div className="unlock-panel">
        <Brand />
        {!vault.status ? (
          <p className="muted">Opening your information?</p>
        ) : (
          <>
            <h1>{creating ? 'Get started' : 'Restore your existing information'}</h1>
            <p className="muted">
              {creating
                ? 'Your information stays on this device. Start filling your profile.'
                : 'Enter your previous vault password once to migrate your saved information.'}
            </p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void vault.authenticate(password, creating);
              }}
            >
              {!creating && (
                <label>
                  Previous vault password
                  <input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    autoFocus
                  />
                </label>
              )}
              <button className="button primary wide" disabled={vault.busy}>
                {creating ? 'Get started' : 'Migrate information'}
              </button>
            </form>
          </>
        )}
        <ErrorNotice message={vault.error} />
      </div>
    </div>
  );
}
export function ProfileSelect({ vault }: { vault: VaultController }) {
  return (
    <label className="profile-select">
      <span>Active profile</span>
      <div className="select-wrap">
        <select
          aria-label="Active profile"
          value={vault.data?.activeProfileId ?? ''}
          disabled={vault.busy}
          onChange={(event) =>
            void vault.update((data) => {
              data.activeProfileId = event.target.value;
            })
          }
        >
          {vault.data?.profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </select>
        <ChevronDown size={15} />
      </div>
    </label>
  );
}
export function Shortcut({ children }: { children: ReactNode }) {
  return (
    <kbd>
      <Command size={11} />
      {children}
    </kbd>
  );
}
export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
