import { browser } from 'wxt/browser';
import type {
  Candidate,
  CapturedAnswer,
  FillResult,
  ReviewField,
  ScanResult,
  Selection,
  VaultStatus,
} from './types';
import type { VaultSnapshot } from './vault';

export interface Requests {
  status: { args: []; result: VaultStatus };
  create: { args: [string]; result: VaultSnapshot };
  unlock: { args: [string]; result: VaultSnapshot };
  lock: { args: []; result: void };
  read: { args: []; result: VaultSnapshot };
  save: { args: [VaultSnapshot]; result: VaultSnapshot };
  backup: { args: []; result: string };
  restore: { args: [string, string]; result: VaultSnapshot };
  scan: { args: [number?]; result: ScanResult };
  semantic: { args: [string]; result: ReviewField[] };
  capture: { args: [string]; result: CapturedAnswer[] };
  learn: { args: [string, CapturedAnswer[]]; result: number };
  manual: { args: [string, string]; result: Candidate[] };
  fill: { args: [string, Selection[]]; result: FillResult[] };
  undo: { args: [number?]; result: FillResult[] };
  focus: { args: [string, string]; result: void };
  openVault: { args: []; result: void };
}
export type RequestName = keyof Requests;
export type RpcResult<T> = { ok: true; value: T } | { ok: false; error: string };
export async function rpc<K extends RequestName>(
  action: K,
  ...args: Requests[K]['args']
): Promise<Requests[K]['result']> {
  const response = (await browser.runtime.sendMessage({ channel: 'intellifill-ui', action, args })) as
    RpcResult<Requests[K]['result']> | undefined;
  if (!response) throw new Error('Extension service is unavailable. Reload the extension.');
  if (!response.ok) throw new Error(response.error);
  return response.value;
}
