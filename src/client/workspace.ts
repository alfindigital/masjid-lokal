import { bookCurrency } from './ui/book-money';
import type { ApiResult, TargetDto } from '../shared/contracts';
import { apiClient, type LedgerResponseDto } from './api/client';
import { readReadCache, writeReadCache } from './api/read-cache';

export type LedgerLoadResult =
  | {
      masjidId: string;
      status: 'ready';
      data: LedgerResponseDto;
      fromCache: boolean;
      errorMessage: string | null;
    }
  | {
      masjidId: string;
      status: 'error';
      data: null;
      fromCache: false;
      errorMessage: string;
    };

export interface TargetsLoadResult {
  masjidId: string;
  targets: TargetDto[];
  fromServer: boolean;
}

export interface WorkspaceClient {
  getLedger: (masjidId: string) => Promise<ApiResult<LedgerResponseDto>>;
  listTargets: (masjidId: string) => Promise<ApiResult<TargetDto[]>>;
}

export interface LoadWorkspaceOptions {
  allowCacheFallback?: boolean;
  client?: WorkspaceClient;
}

export async function loadMasjidWorkspace(
  masjidId: string,
  options?: LoadWorkspaceOptions,
): Promise<{
  ledgerState: LedgerLoadResult;
  targetsState: TargetsLoadResult;
}> {
  const currency = bookCurrency();
  const allowCacheFallback = options?.allowCacheFallback ?? true;
  const client = options?.client ?? apiClient;

  const [ledgerRes, targetsRes] = await Promise.all([
    client.getLedger(masjidId),
    client.listTargets(masjidId),
  ]);

  let ledgerState: LedgerLoadResult;
  if (ledgerRes.ok) {
    writeReadCache(`ledger:${masjidId}`, ledgerRes.data, currency);
    ledgerState = {
      masjidId,
      status: 'ready',
      data: ledgerRes.data,
      fromCache: false,
      errorMessage: null,
    };
  } else if (ledgerRes.error.code === 'NETWORK_ERROR' && allowCacheFallback) {
    const cached = readReadCache<LedgerResponseDto>(`ledger:${masjidId}`, currency);
    if (cached !== null) {
      ledgerState = {
        masjidId,
        status: 'ready',
        data: cached.data,
        fromCache: true,
        errorMessage: 'Sinyal terputus. Menampilkan data kas tersimpan terakhir.',
      };
    } else {
      ledgerState = {
        masjidId,
        status: 'error',
        data: null,
        fromCache: false,
        errorMessage: ledgerRes.error.message,
      };
    }
  } else {
    ledgerState = {
      masjidId,
      status: 'error',
      data: null,
      fromCache: false,
      errorMessage: ledgerRes.error.message,
    };
  }

  let targets: TargetDto[] = [];
  let fromServer = false;
  if (targetsRes.ok) {
    writeReadCache(`targets:${masjidId}`, targetsRes.data, currency);
    targets = targetsRes.data;
    fromServer = true;
  } else if (targetsRes.error.code === 'NETWORK_ERROR' && allowCacheFallback) {
    const cachedTargets = readReadCache<TargetDto[]>(`targets:${masjidId}`, currency);
    if (cachedTargets !== null) {
      targets = cachedTargets.data;
    }
  }

  return {
    ledgerState,
    targetsState: { masjidId, targets, fromServer },
  };
}

/**
 * Returns ledger data only when freshly loaded from the server (`fromCache === false`),
 * rejecting cached read-only fallbacks during revision-conflict (`409`) recovery.
 */
export function resolveFreshReloadLedger(ledgerState: LedgerLoadResult): LedgerResponseDto | null {
  if (ledgerState.status !== 'ready' || ledgerState.fromCache) {
    return null;
  }
  return ledgerState.data;
}
