import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { ScanLine, ShieldCheck, Vault } from 'lucide-react';
import { rpc } from '../core/rpc';
import type { ScanResult } from '../core/types';
import { Brand, ErrorNotice, Unlock } from './components';
import { Review } from './Review';
import { useVault } from './useVault';

export function SidePanel() {
  const vault = useVault();
  const [scan, setScan] = useState<ScanResult>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const tabParam = new URLSearchParams(location.search).get('tab');
  const fieldParam = new URLSearchParams(location.search).get('field');
  async function scanPage() {
    setBusy(true);
    setError('');
    try {
      const scanned = await rpc('scan', tabParam === null ? undefined : Number(tabParam));
      setScan(
        fieldParam
          ? { ...scanned, fields: scanned.fields.filter((item) => item.field.id === fieldParam) }
          : scanned,
      );
    } catch (error) {
      setScan(undefined);
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    setScan(undefined);
    if (vault.data) void scanPage();
  }, [vault.data?.activeProfileId]);
  useEffect(() => {
    const onActivated = () => {
      if (!tabParam) {
        setScan(undefined);
        setError('Scan the newly selected website.');
      }
    };
    browser.tabs.onActivated.addListener(onActivated);
    return () => browser.tabs.onActivated.removeListener(onActivated);
  }, [tabParam]);
  if (!vault.data) return <Unlock vault={vault} />;
  return (
    <main className="side-panel">
      <header className="topbar">
        <Brand small />
        <div className="row">
          <button className="icon-button" title="Open vault" onClick={() => void rpc('openVault')}>
            <Vault size={17} />
          </button>
        </div>
      </header>
      <div className="panel-body">
        <h1>Form review</h1>
        <p className="muted mono">{scan?.origin ?? 'Active website'}</p>

        <button className="button wide" disabled={busy} onClick={() => void scanPage()}>
          <ScanLine size={16} />
          {busy ? 'Scanning…' : 'Scan current form'}
        </button>
        <ErrorNotice message={error || vault.error} />
        {scan ? (
          <Review scan={scan} onRefresh={scanPage} />
        ) : (
          <div className="empty-state">
            <ShieldCheck size={28} />
            <strong>Review before filling</strong>
            <p>Scan a permitted website to see recommendations and choose the information to insert.</p>
          </div>
        )}
      </div>
    </main>
  );
}
