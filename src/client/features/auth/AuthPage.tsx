import { t, english, languageLink } from '../../ui/i18n';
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
  submitLabelLogin = t("Masuk", "Sign in"),
  submitLabelRegister = t("Daftar akun", "Create account"),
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
        localErrors['name'] = t("Nama harus diisi antara 1 hingga 100 karakter.", "Enter a name between 1 and 100 characters.");
      }
    }

    if (normalizedEmail.length === 0 || !EMAIL_PATTERN.test(normalizedEmail)) {
      localErrors['email'] = t("Format alamat email tidak valid.", "Enter a valid email address.");
    }

    if (mode === 'register') {
      if (password.length < MIN_PASSWORD_LENGTH) {
        localErrors['password'] = t("Kata sandi minimal 10 karakter.", "Use at least 10 characters.");
      } else if (password.length > MAX_PASSWORD_LENGTH) {
        localErrors['password'] = t("Kata sandi maksimal 256 karakter.", "Use up to 256 characters.");
      }
    } else if (password.length === 0) {
      localErrors['password'] = t("Kata sandi wajib diisi.", "Enter your password.");
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setAlertMessage(t("Periksa kembali isian formulir di bawah ini.", "Check the fields below."));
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
      <div className="auth-tabs" role="tablist" aria-label={t("Pilihan akun", "Account options")}>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          className={mode === 'login' ? 'auth-tab auth-tab-active' : 'auth-tab'}
          disabled={busy}
          onClick={() => {
            switchMode('login');
          }}
        > {t("Masuk", "Sign in")} </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'register'}
          className={mode === 'register' ? 'auth-tab auth-tab-active' : 'auth-tab'}
          disabled={busy}
          onClick={() => {
            switchMode('register');
          }}
        > {t("Daftar", "Register")} </button>
      </div>

      <FormAlert message={alertMessage} items={summaryItems} />

      <form className="form" noValidate onSubmit={(e) => void handleSubmit(e)}>
        {mode === 'register' ? (
          <TextField
            id="auth-name"
            label={t("Nama lengkap", "Full name")}
            value={name}
            onChange={setName}
            autoComplete="name"
            placeholder={t("Contoh: Ahmad Fauzi", "Example: Ahmad Fauzi")}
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
          label={t("Kata sandi", "Password")}
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          required
          disabled={busy}
          hint={mode === 'register' ? t("Minimal 10 karakter.", "At least 10 characters.") : undefined}
          error={fieldErrors['password']}
        />

        <button type="submit" className="button-primary" disabled={busy}>
          {busy
            ? t("Memproses...", "Please wait...")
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
        <a href={languageLink()} hrefLang={english ? "id" : "en"}>{english ? "Bahasa Indonesia" : "English"}</a>
        <BrandMark />
        <h1>Masjid Lokal</h1>
        <p className="shell-subtitle"> {t("Platform kas, laporan Jumat, dan transparansi masjid yang rapi dan gratis.", "Manage mosque funds, prepare Friday reports and share updates with your community for free.")} </p>
        <a className="button-primary" href={english ? '/demo?lang=en' : '/demo'}>{t('Coba demo tanpa akun','Try the demo without signing in')}</a>
      </header>
      <section className="panel" aria-label={t("Autentikasi pengurus", "Staff sign-in")}>
        <AuthForm onAuthenticated={onAuthenticated} />
      </section>
      {english ? <section className="panel intro-block">
        <h2>One ledger for your mosque team</h2>
        <p>Record donations and expenses, track fundraising goals and prepare a Friday report. Keep donor identities and internal notes out of public summaries.</p>
        <h2>Start with your mosque</h2>
        <p>Create an account, choose IDR, USD, MYR or SAR and invite your team. Each ledger keeps its original currency. Only Indonesian time zones are available.</p>
        <h2>What can the community see?</h2>
        <p>Choose what to publish on your public page or mosque display. Manage zakat separately from operating funds. Download your records for your own archive.</p>
        <p>Masjid Lokal is open source. An internet connection is required to save changes. It records payments and does not transfer money.</p>
      </section> : <IntroSection />}
    </main>
  );
}
