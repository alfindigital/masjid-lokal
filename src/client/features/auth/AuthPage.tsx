import { useState, type SubmitEvent } from 'react';
import { textLength } from '../../../domain/primitives';
import type { MeDto } from '../../../shared/contracts';
import { apiClient } from '../../api/client';
import { FormAlert, TextField, type SummaryItem } from '../../ui/fields';
import { BrandMark } from '../../ui/icons';
import { IntroSection } from './IntroSection';

type AuthMode = 'login' | 'register';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 256;
const MAX_NAME_LENGTH = 100;

interface AuthFormProps {
  initialMode?: AuthMode;
  submitLabelLogin?: string;
  submitLabelRegister?: string;
  onAuthenticated: (me: MeDto) => void | Promise<void>;
}

export function AuthForm({
  initialMode = 'login',
  submitLabelLogin = 'Masuk',
  submitLabelRegister = 'Daftar akun',
  onAuthenticated,
}: AuthFormProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function switchMode(nextMode: AuthMode) {
    if (nextMode === mode || busy) return;
    setMode(nextMode);
    setAlertMessage(null);
    setFieldErrors({});
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const trimmedName = name.trim();
    const normalizedEmail = email.trim().toLowerCase();
    const localErrors: Record<string, string> = {};

    if (mode === 'register') {
      const nameLen = textLength(trimmedName);
      if (nameLen < 1 || nameLen > MAX_NAME_LENGTH) {
        localErrors['name'] = 'Nama harus diisi antara 1 hingga 100 karakter.';
      }
    }

    if (normalizedEmail.length === 0 || !EMAIL_PATTERN.test(normalizedEmail)) {
      localErrors['email'] = 'Format alamat email tidak valid.';
    }

    if (mode === 'register') {
      if (password.length < MIN_PASSWORD_LENGTH) {
        localErrors['password'] = 'Kata sandi minimal 10 karakter.';
      } else if (password.length > MAX_PASSWORD_LENGTH) {
        localErrors['password'] = 'Kata sandi maksimal 256 karakter.';
      }
    } else if (password.length === 0) {
      localErrors['password'] = 'Kata sandi wajib diisi.';
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setAlertMessage('Periksa kembali isian formulir di bawah ini.');
      return;
    }

    setBusy(true);
    setAlertMessage(null);
    setFieldErrors({});

    try {
      const result =
        mode === 'login'
          ? await apiClient.login({ email: normalizedEmail, password })
          : await apiClient.register({ name: trimmedName, email: normalizedEmail, password });

      if (!result.ok) {
        setAlertMessage(result.error.message);
        setFieldErrors(result.error.fieldErrors ?? {});
        return;
      }

      await onAuthenticated(result.data);
    } finally {
      setBusy(false);
    }
  }

  const summaryItems: SummaryItem[] = Object.entries(fieldErrors).map(([field, text]) => ({
    fieldId: `auth-${field}`,
    text,
  }));

  return (
    <div className="form">
      <div className="auth-tabs" role="tablist" aria-label="Pilihan akun">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          className={mode === 'login' ? 'auth-tab auth-tab-active' : 'auth-tab'}
          disabled={busy}
          onClick={() => {
            switchMode('login');
          }}
        >
          Masuk
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'register'}
          className={mode === 'register' ? 'auth-tab auth-tab-active' : 'auth-tab'}
          disabled={busy}
          onClick={() => {
            switchMode('register');
          }}
        >
          Daftar
        </button>
      </div>

      <FormAlert message={alertMessage} items={summaryItems} />

      <form className="form" noValidate onSubmit={(e) => void handleSubmit(e)}>
        {mode === 'register' ? (
          <TextField
            id="auth-name"
            label="Nama lengkap"
            value={name}
            onChange={setName}
            autoComplete="name"
            placeholder="Contoh: Ahmad Fauzi"
            required
            disabled={busy}
            error={fieldErrors['name']}
          />
        ) : null}

        <TextField
          id="auth-email"
          label="Email"
          type="email"
          inputMode="email"
          value={email}
          onChange={setEmail}
          autoComplete="email"
          placeholder="pengurus@masjid.id"
          required
          disabled={busy}
          error={fieldErrors['email']}
        />

        <TextField
          id="auth-password"
          label="Kata sandi"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          required
          disabled={busy}
          hint={mode === 'register' ? 'Minimal 10 karakter.' : undefined}
          error={fieldErrors['password']}
        />

        <button type="submit" className="button-primary" disabled={busy}>
          {busy
            ? 'Memproses...'
            : mode === 'login'
              ? submitLabelLogin
              : submitLabelRegister}
        </button>
      </form>
    </div>
  );
}

interface AuthPageProps {
  onAuthenticated: (me: MeDto) => void;
}

export function AuthPage({ onAuthenticated }: AuthPageProps) {
  return (
    <main className="shell">
      <header className="shell-head">
        <BrandMark />
        <h1>Masjid Lokal</h1>
        <p className="shell-subtitle">
          Platform kas, laporan Jumat, dan transparansi masjid yang rapi dan gratis.
        </p>
      </header>
      <section className="panel" aria-label="Autentikasi pengurus">
        <AuthForm onAuthenticated={onAuthenticated} />
      </section>
      <IntroSection />
    </main>
  );
}
