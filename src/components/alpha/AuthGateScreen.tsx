'use client';

import { useState } from 'react';
import { Lock, KeyRound, ShieldAlert, Copy, Check, LogIn } from 'lucide-react';
import { AlphaLogo } from './AlphaLogo';
import { copyTextSafely } from '@/lib/clipboard';

interface AuthGateScreenProps {
  authStatus: {
    initialized: boolean;
    isAuthenticated: boolean;
    account: any | null;
    deviceId: string;
    hostname: string;
    isDevMode: boolean;
  };
  onAuthenticated: (account: any) => void;
}

export function AuthGateScreen({ authStatus, onAuthenticated }: AuthGateScreenProps) {
  const [tab, setTab] = useState<'login' | 'activate' | 'recover'>(
    authStatus.initialized ? 'login' : 'activate'
  );
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [activationToken, setActivationToken] = useState('');
  const [recoveryWordsInput, setRecoveryWordsInput] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [rememberSession, setRememberSession] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  // Estado para el modal único de las 12 palabras tras activar
  const [generatedWords, setGeneratedWords] = useState<string[] | null>(null);
  const [pendingAccount, setPendingAccount] = useState<any>(null);
  const [copiedWords, setCopiedWords] = useState(false);
  const [confirmedBackup, setConfirmedBackup] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.alphaAPI?.authGateLogin) return;
    setErrorMsg('');
    setInfoMsg('');
    setIsBusy(true);
    try {
      const res = await window.alphaAPI.authGateLogin({
        identifier,
        password,
        rememberSession
      });
      if (res.success) {
        onAuthenticated(res.account);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error al iniciar sesión.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.alphaAPI?.authGateActivate) return;
    setErrorMsg('');
    setInfoMsg('');
    setIsBusy(true);
    try {
      const res = await window.alphaAPI.authGateActivate({
        username,
        email,
        password,
        activationToken,
        rememberSession
      });
      if (res.success && Array.isArray(res.recoveryWords)) {
        setPendingAccount(res.account);
        setGeneratedWords(res.recoveryWords);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo activar la licencia.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.alphaAPI?.authGateRecover) return;
    setErrorMsg('');
    setInfoMsg('');
    setIsBusy(true);
    try {
      const res = await window.alphaAPI.authGateRecover({
        identifier,
        recoveryWords: recoveryWordsInput,
        newPassword
      });
      if (res.success) {
        onAuthenticated(res.account);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo recuperar el acceso.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleEmergencyLock = async () => {
    if (!window.alphaAPI?.authGateRevokeLock) return;
    setErrorMsg('');
    setInfoMsg('');
    setIsBusy(true);
    try {
      const res = await window.alphaAPI.authGateRevokeLock({
        identifier,
        recoveryWords: recoveryWordsInput
      });
      setInfoMsg(res.message);
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo bloquear la copia.');
    } finally {
      setIsBusy(false);
    }
  };

  // Pantalla modal obligatoria de las 12 palabras semilla (solo se muestra una vez)
  if (generatedWords && pendingAccount) {
    return (
      <div className="flex w-full h-screen bg-[#05050a] text-[#f5f5f0] font-sans antialiased justify-center items-center relative overflow-hidden">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.01)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.01)_1px,transparent_1px)] bg-[size:40px_40px] pointer-events-none" />
        <div className="w-[600px] max-w-[92vw] bg-[#090911]/95 backdrop-blur-xl border border-purple-500/30 rounded-2xl p-7 shadow-2xl relative z-10 space-y-5">
          <div className="flex items-center gap-3 border-b border-white/10 pb-4">
            <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
              <ShieldAlert className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h2 className="text-sm font-bold uppercase tracking-widest text-white font-mono">
                Frase de Seguridad de 12 Palabras
              </h2>
              <p className="text-[11px] text-gray-400">
                Guárdalas en un lugar seguro. No volverán a mostrarse y sirven para recuperar o bloquear tu copia en caso de pérdida o robo.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {generatedWords.map((word, idx) => (
              <div
                key={`${idx}-${word}`}
                className="px-3 py-2 rounded-xl bg-[#05050a] border border-white/10 flex items-center gap-2 font-mono text-xs"
              >
                <span className="text-[10px] text-purple-400 font-bold w-5">{idx + 1}.</span>
                <span className="text-white font-semibold tracking-wide">{word}</span>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={async () => {
                const ok = await copyTextSafely(generatedWords.join(' '));
                if (ok) {
                  setCopiedWords(true);
                  setTimeout(() => setCopiedWords(false), 2000);
                }
              }}
              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-mono text-gray-200 flex items-center gap-1.5 transition-all"
            >
              {copiedWords ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-purple-400" />}
              {copiedWords ? 'Copiadas' : 'Copiar 12 palabras'}
            </button>

            <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={confirmedBackup}
                onChange={(e) => setConfirmedBackup(e.target.checked)}
                className="accent-purple-500 w-4 h-4 rounded"
              />
              He guardado mis 12 palabras de recuperación
            </label>
          </div>

          <button
            type="button"
            disabled={!confirmedBackup}
            onClick={() => onAuthenticated(pendingAccount)}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 text-xs font-mono font-bold uppercase tracking-widest text-white disabled:opacity-40 hover:opacity-95 transition-all"
          >
            Entrar en Alpha
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex w-full h-screen bg-[#05050a] text-[#f5f5f0] font-sans antialiased justify-center items-center relative overflow-hidden">
      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.01)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.01)_1px,transparent_1px)] bg-[size:40px_40px] pointer-events-none" />
      <div className="absolute top-[20%] left-[25%] w-[380px] h-[380px] bg-blue-700/10 rounded-full blur-[110px] pointer-events-none" />
      <div className="absolute bottom-[20%] right-[25%] w-[380px] h-[380px] bg-purple-700/10 rounded-full blur-[110px] pointer-events-none" />

      <div className="w-[520px] max-w-[92vw] bg-[#090911]/90 backdrop-blur-xl border border-white/10 rounded-2xl p-7 shadow-2xl relative z-10 space-y-5">
        <div className="flex flex-col items-center text-center">
          <AlphaLogo
            sizeClass="w-16 h-16"
            className="mb-3 shadow-[0_0_24px_rgba(96,165,250,0.28)] ring-1 ring-purple-500/30"
          />
          <h1 className="text-base font-bold uppercase tracking-[0.22em] text-white">Acceso Seguro Alpha</h1>
          <p className="text-[11px] text-gray-500 font-mono mt-1">
            {authStatus.hostname} · {authStatus.deviceId}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-1.5 bg-[#05050a] p-1 rounded-xl border border-white/5">
          <button
            type="button"
            onClick={() => { setTab('login'); setErrorMsg(''); setInfoMsg(''); }}
            className={`py-2 rounded-lg text-[10px] font-mono uppercase font-bold transition-all flex items-center justify-center gap-1.5 ${
              tab === 'login' ? 'bg-purple-600/25 text-purple-200 border border-purple-500/40' : 'text-gray-400 hover:text-white'
            }`}
          >
            <LogIn className="w-3.5 h-3.5" />
            Entrar
          </button>
          <button
            type="button"
            onClick={() => { setTab('activate'); setErrorMsg(''); setInfoMsg(''); }}
            className={`py-2 rounded-lg text-[10px] font-mono uppercase font-bold transition-all flex items-center justify-center gap-1.5 ${
              tab === 'activate' ? 'bg-purple-600/25 text-purple-200 border border-purple-500/40' : 'text-gray-400 hover:text-white'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            Activar Token
          </button>
          <button
            type="button"
            onClick={() => { setTab('recover'); setErrorMsg(''); setInfoMsg(''); }}
            className={`py-2 rounded-lg text-[10px] font-mono uppercase font-bold transition-all flex items-center justify-center gap-1.5 ${
              tab === 'recover' ? 'bg-purple-600/25 text-purple-200 border border-purple-500/40' : 'text-gray-400 hover:text-white'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            12 Palabras
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-[11px] text-red-300 font-mono">
            {errorMsg}
          </div>
        )}
        {infoMsg && (
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-300 font-mono">
            {infoMsg}
          </div>
        )}

        {tab === 'login' && (
          <form onSubmit={handleLogin} className="space-y-3.5">
            <div>
              <label className="block text-[10px] font-mono uppercase text-gray-400 mb-1">Usuario o Correo</label>
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="alberto@alphaaddiction.com"
                className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white font-mono outline-none focus:border-purple-500/50"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-gray-400 mb-1">Contraseña</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white font-mono outline-none focus:border-purple-500/50"
              />
            </div>
            <label className="flex items-center gap-2 text-[11px] text-gray-400 cursor-pointer">
              <input
                type="checkbox"
                checked={rememberSession}
                onChange={(e) => setRememberSession(e.target.checked)}
                className="accent-purple-500"
              />
              Recordar sesión en este equipo
            </label>
            <button
              type="submit"
              disabled={isBusy}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 text-xs font-mono font-bold uppercase tracking-wider text-white hover:opacity-90 disabled:opacity-50"
            >
              {isBusy ? 'Verificando...' : 'Iniciar Sesión'}
            </button>
          </form>
        )}

        {tab === 'activate' && (
          <form onSubmit={handleActivate} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-mono uppercase text-gray-400 mb-1">Usuario</label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Alberto"
                  className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-gray-400 mb-1">Correo</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="correo@ejemplo.com"
                  className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
                />
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-gray-400 mb-1">Contraseña (mín. 8 caracteres)</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Crea una contraseña segura"
                className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[10px] font-mono uppercase text-gray-400">Token de Acceso Alpha</label>
                <span className="text-[9px] font-mono text-gray-500">Emitido por Alpha Administrator</span>
              </div>
              <input
                type="text"
                required
                value={activationToken}
                onChange={(e) => setActivationToken(e.target.value)}
                placeholder="ALPHA-XXXX-XXXX-XXXX"
                className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-purple-200 font-mono outline-none focus:border-purple-500/50"
              />
              <p className="text-[10px] text-gray-500 font-mono mt-1">
                Activa tu cuenta y vincula automáticamente Alpha Cloud sin claves adicionales.
              </p>
            </div>
            <button
              type="submit"
              disabled={isBusy}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 text-xs font-mono font-bold uppercase tracking-wider text-white hover:opacity-90 disabled:opacity-50"
            >
              {isBusy ? 'Activando...' : 'Activar Cuenta y Generar 12 Palabras'}
            </button>
          </form>
        )}

        {tab === 'recover' && (
          <form onSubmit={handleRecover} className="space-y-3">
            <div>
              <label className="block text-[10px] font-mono uppercase text-gray-400 mb-1">Usuario o Correo</label>
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="alberto@alphaaddiction.com"
                className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-gray-400 mb-1">Frase de 12 Palabras</label>
              <textarea
                rows={2}
                required
                value={recoveryWordsInput}
                onChange={(e) => setRecoveryWordsInput(e.target.value)}
                placeholder="Escribe las 12 palabras separadas por espacios"
                className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50 resize-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono uppercase text-gray-400 mb-1">Nueva Contraseña (para recuperar)</label>
              <input
                type="password"
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Mínimo 8 caracteres"
                className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="submit"
                disabled={isBusy}
                className="py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 text-[10px] font-mono font-bold uppercase text-white hover:opacity-90 disabled:opacity-50"
              >
                Restablecer Acceso
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleEmergencyLock}
                className="py-2.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-[10px] font-mono font-bold uppercase text-red-300 disabled:opacity-50"
              >
                Bloquear por Robo
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
