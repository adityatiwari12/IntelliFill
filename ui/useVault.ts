import { useEffect } from 'react';
import { create } from 'zustand';
import { rpc } from '../core/rpc';
import type { VaultData, VaultStatus } from '../core/types';
import type { VaultSnapshot } from '../core/vault';

interface VaultUiState {
  status?: VaultStatus;
  snapshot?: VaultSnapshot;
  error: string;
  busy: boolean;
}
const useVaultStore = create<VaultUiState>(() => ({ error: '', busy: false }));
export function useVault() {
  const { status, snapshot, error, busy } = useVaultStore();
  const setStatus = (status: VaultStatus | undefined) => useVaultStore.setState({ status });
  const setSnapshot = (snapshot: VaultSnapshot | undefined) => useVaultStore.setState({ snapshot });
  const setError = (error: string) => useVaultStore.setState({ error });
  const setBusy = (busy: boolean) => useVaultStore.setState({ busy });
  async function refresh() {
    try {
      const state = await rpc('status');
      setStatus(state);
      setSnapshot(state.unlocked ? await rpc('read') : undefined);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to read vault');
    }
  }
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      void rpc('status')
        .then(async (next) => {
          setStatus(next);
          if (!next.unlocked) setSnapshot(undefined);
          else if (
            !useVaultStore.getState().busy &&
            useVaultStore.getState().snapshot?.revision !== next.revision
          ) {
            const updated = await rpc('read');
            if (
              !useVaultStore.getState().busy &&
              (useVaultStore.getState().snapshot?.revision ?? 0) < updated.revision
            )
              setSnapshot(updated);
          }
        })
        .catch(() => {
          setSnapshot(undefined);
          setStatus(undefined);
        });
    }, 3000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = snapshot?.data.settings.theme ?? 'dark';
  }, [snapshot?.data.settings.theme]);
  async function authenticate(password: string, create: boolean) {
    setBusy(true);
    setError('');
    try {
      setSnapshot(await rpc(create ? 'create' : 'unlock', password));
      setStatus({ exists: true, unlocked: true });
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to unlock');
    } finally {
      setBusy(false);
    }
  }
  async function lock() {
    await rpc('lock');
    setSnapshot(undefined);
    setStatus({ exists: true, unlocked: false });
  }
  async function update(change: (data: VaultData) => void): Promise<boolean> {
    if (!snapshot) return false;
    setBusy(true);
    setError('');
    try {
      const data = structuredClone(snapshot.data);
      change(data);
      try {
        setSnapshot(await rpc('save', { data, revision: snapshot.revision }));
      } catch (error) {
        // IntelliFill learns from forms in the background, so the vault may have moved on.
        // Re-apply this change to the latest version instead of failing.
        if (!(error instanceof Error) || !/changed in another window/.test(error.message)) throw error;
        const latest = await rpc('read');
        const merged = structuredClone(latest.data);
        change(merged);
        setSnapshot(await rpc('save', { data: merged, revision: latest.revision }));
      }
      return true;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to save');
      return false;
    } finally {
      setBusy(false);
    }
  }
  return {
    status,
    snapshot,
    data: snapshot?.data,
    error,
    setError,
    busy,
    authenticate,
    lock,
    update,
    refresh,
  };
}
export type VaultController = ReturnType<typeof useVault>;
