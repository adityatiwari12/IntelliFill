import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ClipboardList,
  Globe2,
  PanelRight,
  ScanLine,
  Settings,
  ShieldCheck,
  Undo2,
  Vault,
} from 'lucide-react';
import { rpc } from '../core/rpc';
import type { ScanResult } from '../core/types';
import { Brand, ErrorNotice, Unlock } from './components';
import { Review } from './Review';
import { useVault } from './useVault';

export function Popup() {
  const vault = useVault();
  const [site, setSite] = useState('');
  const [tabId, setTabId] = useState<number>();
  const [scan, setScan] = useState<ScanResult>();
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    void browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      setTabId(tab?.id);
      try {
        setSite(new URL(tab?.url ?? '').hostname);
      } catch {
        setSite('');
      }
    });
  }, []);
  useEffect(() => {
    setScan(undefined);
    setReview(false);
  }, [vault.data?.activeProfileId, vault.status?.unlocked]);
  async function scanPage(fillReady = false) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      let scanned = await rpc('scan', tabId);
      if (fillReady) {
        const selections = scanned.fields
          .filter((item) => item.status === 'ready' && item.candidates[0])
          .map((item) => ({
            fieldId: item.field.id,
            entryId: item.candidates[0]!.entryId,
            key: item.candidates[0]!.key,
            overwrite: false,
            sensitiveConfirmed: false,
            remember: true,
          }));
        if (selections.length) {
          const result = await rpc('fill', scanned.id, selections);
          setNotice(
            `${result.filter((item) => item.ok).length} fields filled. Complete the remaining answers and IntelliFill will remember them.`,
          );
          scanned = await rpc('scan', tabId);
        }
      }
      setScan(scanned);
      setReview(true);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function openPanel() {
    if (tabId === undefined) return;
    try {
      await browser.sidePanel.open({ tabId });
    } catch {
      await browser.tabs.create({
        url: new URL(`?tab=${tabId}`, browser.runtime.getURL('/review.html')).href,
      });
    }
  }
  async function undo() {
    try {
      const result = await rpc('undo', tabId);
      setNotice(
        result.length
          ? `${result.filter((item) => item.ok).length} fields restored.`
          : 'No recent fill to undo.',
      );
    } catch (error) {
      setError((error as Error).message);
    }
  }
  if (!vault.data)
    return (
      <main className="popup">
        <Unlock vault={vault} />
      </main>
    );
  const counts = [
    scan?.fields.length ?? 0,
    scan?.fields.filter((field) => field.status === 'ready').length ?? 0,
    scan?.fields.filter((field) => field.status === 'attention' || field.status === 'populated').length ?? 0,
    scan?.fields.filter((field) => field.status === 'unsupported').length ?? 0,
  ];
  return (
    <main className="popup">
      <header className="topbar">
        <Brand small />
        <div className="row">
          <button className="icon-button" title="Settings" onClick={() => void rpc('openVault')}>
            <Settings size={16} />
          </button>
        </div>
      </header>
      <div className="popup-body">
        <div className="site-card">
          <div className="site-icon">
            <Globe2 size={20} />
          </div>
          <div className="grow">
            <strong>{site || 'No active website'}</strong>
            <span className="muted">{scan ? `${counts[0]} fields detected` : 'Ready to scan'}</span>
          </div>
          <span className="status-dot" title="Vault unlocked" />
        </div>

        <ErrorNotice message={error || vault.error} />
        {notice && <div className="notice">{notice}</div>}
        {review && scan ? (
          <>
            <button className="text-button" onClick={() => setReview(false)}>
              ← Overview
            </button>
            <Review scan={scan} onRefresh={scanPage} />
          </>
        ) : (
          <>
            <div className="section-label">
              <ClipboardList size={15} /> Form analysis
            </div>
            <div className="stats-grid">
              {['Detected fields', 'Ready to fill', 'Needs attention', 'Unsupported'].map((label, i) => (
                <div className="stat" key={label}>
                  <span>{label}</span>
                  <strong className={i === 1 ? 'success-text' : i === 2 ? 'warning-text' : ''}>
                    {scan ? counts[i] : '–'}
                  </strong>
                </div>
              ))}
            </div>
            <button
              className="button primary wide"
              disabled={busy}
              onClick={() => (scan ? setReview(true) : void scanPage(true))}
            >
              {scan ? <Check size={17} /> : <ScanLine size={17} />}{' '}
              {busy ? 'Filling…' : scan ? 'Review form' : 'Fill application'}
              <ArrowRight className="push" size={16} />
            </button>
            {scan && (
              <button className="button wide" disabled={busy} onClick={() => void scanPage()}>
                <ScanLine size={16} /> Scan again
              </button>
            )}
            <button className="button wide" onClick={() => void undo()}>
              <Undo2 size={16} /> Undo last autofill
            </button>
            <div className="divider" />
            <button className="menu-row" onClick={() => void rpc('openVault')}>
              <Vault size={17} /> Open vault <ArrowUpRight size={15} className="push" />
            </button>
            <button className="menu-row" onClick={() => void openPanel()}>
              <PanelRight size={17} /> Open side panel <ArrowUpRight size={15} className="push" />
            </button>
          </>
        )}
      </div>
      <footer className="popup-footer">
        <ShieldCheck size={13} /> Vault unlocked{' '}
        <span className="push">Local only · v{browser.runtime.getManifest().version}</span>
      </footer>
    </main>
  );
}
