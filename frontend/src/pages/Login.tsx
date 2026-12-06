import { useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, BriefcaseBusiness, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail, ShieldCheck, UsersRound } from 'lucide-react';
import { DEMO_USERS, type Role } from '../types';
import { useApp } from '../store/AppContext';
import { ApiError, apiEnabled, apiRequest, apiTokenKey } from '../utils/api';

type LoginResponse = { accessToken: string; mustChangePassword: boolean; user: { id:string; role: string; fullName: string } };
const uiRole = (role: string): Role => role === 'BDLead' ? 'BD Lead' : role as Role;

export default function Login() {
  const [show, setShow] = useState(false);
  const rememberKey = 'bdcrm-remember-email-enabled';
  const [rememberEmail, setRememberEmail] = useState(() => localStorage.getItem(rememberKey) === 'true');
  const [email, setEmail] = useState(() => localStorage.getItem(rememberKey) === 'true' ? localStorage.getItem('bdcrm-remembered-email') ?? '' : '');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [networkError, setNetworkError] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [mode, setMode] = useState<'login' | 'forgot' | 'reset' | 'change'>(new URLSearchParams(window.location.search).has('token') ? 'reset' : 'login');
  const [params] = useSearchParams();
  const nav = useNavigate();
  const { setRole, refreshFromApi, notify } = useApp();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setMessage('');
    if (rememberEmail) { localStorage.setItem(rememberKey, 'true'); localStorage.setItem('bdcrm-remembered-email', email); }
    else { localStorage.setItem(rememberKey, 'false'); localStorage.removeItem('bdcrm-remembered-email'); }
    try {
      if (mode === 'forgot') {
        await apiRequest('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) });
        setMessage('If this account is active, we sent a password reset link.');
      } else if (mode === 'reset') {
        await apiRequest('/api/auth/reset-password', { method: 'POST', body: JSON.stringify({ email, token: params.get('token') ?? '', newPassword }) });
        setMessage('Password reset. You can now sign in.'); setMode('login');
      } else if (mode === 'change') {
        await apiRequest('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: password, newPassword }) });
        sessionStorage.removeItem(apiTokenKey); setPassword(''); setNewPassword(''); setMessage('Password changed. Please sign in again.'); setMode('login');
      } else if (apiEnabled) {
        const response = await apiRequest<LoginResponse>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
        sessionStorage.setItem(apiTokenKey, response.accessToken); sessionStorage.setItem('bdcrm-api-user-id', response.user.id); sessionStorage.setItem('bdcrm-api-role', uiRole(response.user.role)); sessionStorage.setItem('bdcrm-api-name', response.user.fullName); setRole(uiRole(response.user.role));
        if (!response.mustChangePassword) {
          try {
            await refreshFromApi(uiRole(response.user.role));
          } catch {
            // The credentials have already been accepted. Do not leave the
            // user on the sign-in form or imply their password was rejected.
            nav('/');
            notify('You are signed in, but CRM data could not be loaded. Check the connection and refresh the page.', 'error');
            return;
          }
        }
        if (response.mustChangePassword) setMode('change'); else nav('/');
      } else {
        const user = DEMO_USERS.find(item => item.email.toLowerCase() === email.toLowerCase());
        if (!user) throw new Error('Choose one of the demo accounts below.');
        sessionStorage.setItem('bdcrm-demo-session', 'true'); sessionStorage.setItem('bdcrm-demo-role', user.role); sessionStorage.setItem('bdcrm-demo-name', user.name);
        setRole(user.role); nav('/');
      }
    } catch (reason) {
      if (mode === 'login' && apiEnabled) {
        if (reason instanceof ApiError && reason.status === 401) { setError('The e-mail or password is not correct.'); setNetworkError(false); }
        else { setError("Couldn't sign in. Check your connection and try again."); setNetworkError(true); }
      } else { setError(reason instanceof Error ? reason.message : 'Unable to continue.'); setNetworkError(false); }
    }
    finally { busyRef.current = false; setBusy(false); }
  }

  const heading = mode === 'forgot' ? 'Reset your password' : mode === 'reset' ? 'Choose a new password' : mode === 'change' ? 'Change your password' : 'Welcome back';
  const action = busy ? (mode === 'login' ? 'Signing in…' : 'Please wait…') : mode === 'login' ? 'SIGN IN' : mode === 'forgot' ? 'Send reset link' : mode === 'reset' ? 'Reset password' : 'Save new password';

  function updateEmail(value: string) { setEmail(value); setError(''); setNetworkError(false); if (rememberEmail) localStorage.setItem('bdcrm-remembered-email', value); }
  function updatePassword(value: string) { setPassword(value); setError(''); setNetworkError(false); }

  return <main className="login-shell">
    <section className="login-story" aria-label="BD CRM overview">
      <div className="login-story-glow login-story-glow-one"/><div className="login-story-glow login-story-glow-two"/>
      <div className="login-brand"><span className="brand-mark"><span>bd</span><i/></span><span className="login-brand-copy"><b>BD CRM</b><small>RELATIONSHIP DESK</small></span></div>
      <div className="login-story-copy"><span className="login-kicker"><i/> BUSINESS DEVELOPMENT WORKSPACE</span><h1>Every relationship.<br/><em>Moving forward.</em></h1><p>Keep account intelligence, stakeholder conversations, and hiring opportunities connected in one clear workspace.</p>
        <div className="login-story-points"><div><UsersRound size={17}/><span><b>Know your network</b><small>See the people behind every account.</small></span></div><div><BriefcaseBusiness size={17}/><span><b>Move work forward</b><small>Track meetings, follow-ups, and open roles.</small></span></div></div>
      </div>
      <div className="login-story-footer"><ShieldCheck size={15}/>{apiEnabled ? 'Secure access for your BD team' : 'Interactive demo for your BD team'} <i/> Built for focused follow-through</div>
    </section>
    <section className="login-panel"><form className="login-form" onSubmit={submit}>
      <div className="login-identity"><span className="login-logo-mark" aria-hidden="true"><b>BD</b><i/></span><span className="login-eyebrow">BD CRM · RELATIONSHIP DESK</span><h2>{heading}</h2><p>{mode === 'login' ? 'Sign in to continue to your relationship desk.' : mode === 'forgot' ? 'Enter your work email and we’ll send a secure reset link.' : mode === 'reset' ? 'Create a new password for your account.' : 'Set a new password to secure your account.'}</p></div>
      {mode !== 'change' && <div className="login-field-group"><label htmlFor="login-email">Work email</label><div className="login-line-field"><Mail size={17}/><input id="login-email" type="email" inputMode="email" autoCapitalize="none" spellCheck={false} value={email} onChange={event => updateEmail(event.target.value)} required autoComplete="email" placeholder="you@company.com"/>{mode === 'reset' && <input className="hidden" value={params.get('token') ?? ''} readOnly />}</div></div>}
      {(mode === 'change' || (mode === 'login' && apiEnabled)) && <div className="login-field-group"><label htmlFor="login-password">{mode === 'change' ? 'Current password' : 'Password'}</label><div className="login-line-field"><LockKeyhole size={17}/><input id="login-password" type={show ? 'text' : 'password'} value={password} onChange={event => updatePassword(event.target.value)} required autoComplete="current-password" autoCorrect="off" autoCapitalize="none" placeholder={mode === 'change' ? 'Current password' : 'Password'}/><button type="button" className="login-password-toggle" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff size={17}/> : <Eye size={17}/>}<span>{show ? 'Hide' : 'Show'}</span></button></div></div>}
      {(mode === 'reset' || mode === 'change') && <div className="login-field-group"><label htmlFor="new-password">New password</label><div className="login-line-field"><LockKeyhole size={17}/><input id="new-password" type="password" value={newPassword} onChange={event => { setNewPassword(event.target.value); setError(''); setNetworkError(false); }} minLength={12} required autoComplete="new-password" autoCorrect="off" autoCapitalize="none" placeholder="New password"/></div></div>}
      {(mode === 'reset' || mode === 'change') && <p className="login-password-hint">At least 12 characters, including uppercase, lowercase, a number, and a symbol.</p>}
      {error && <div role="alert" className="login-alert login-alert-error"><span>{error}</span>{networkError && <button type="submit" className="login-retry" disabled={busy}>Retry</button>}</div>}{message && <p role="status" className="login-alert login-alert-success">{message}</p>}
      {mode === 'login' && <div className="login-options"><label><input type="checkbox" checked={rememberEmail} onChange={event => { const checked = event.target.checked; setRememberEmail(checked); localStorage.setItem(rememberKey, String(checked)); if (!checked) localStorage.removeItem('bdcrm-remembered-email'); }}/><span>Remember me on this device</span></label>{apiEnabled && <button type="button" className="login-text-button" onClick={() => { setError(''); setNetworkError(false); setMode('forgot'); }}>Forgot password?</button>}</div>}
      <button className="login-submit" disabled={busy}>{busy ? <><LoaderCircle className="login-spinner" size={17}/>{action}</> : <>{action}<ArrowRight size={17}/></>}</button>
      {mode !== 'login' && mode !== 'change' && <button type="button" className="login-text-button" onClick={() => setMode('login')}>Back to sign in</button>}
      {!apiEnabled && mode === 'login' && <div className="demo-account-box"><div className="demo-account-heading"><span>DEMO ACCOUNTS</span><small>Select a persona to continue</small></div><div className="demo-account-list">{DEMO_USERS.map(user => <button type="button" key={user.email} className={email.toLowerCase() === user.email.toLowerCase() ? 'is-selected' : ''} aria-pressed={email.toLowerCase() === user.email.toLowerCase()} onClick={() => updateEmail(user.email)}><span>{user.name}</span><small>{user.role}</small></button>)}</div><p>Demo changes are saved in this browser only.</p></div>}
    </form></section>
  </main>;
}
