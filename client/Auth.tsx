import { useState, type FormEvent } from 'react';
import { Check, MessageSquare, ShieldCheck, CircleCheck, Eye, EyeOff } from 'lucide-react';
import type { User } from '../shared/domain';
import { api, errorMessage } from './api';
import { Brand, ErrorNotice } from './components';

export function Auth({ onLogin, notice }: { onLogin: (user: User) => void; notice: string }) {
  const [register, setRegister] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const data = new FormData(event.currentTarget);
    const body = {
      email: String(data.get('email')).trim(),
      password: data.get('password'),
      ...(register ? { name: data.get('name') } : {}),
    };
    try {
      const result = await api<{ user: User }>(`/auth/${register ? 'register' : 'login'}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      onLogin(result.user);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth-page">
      <section className="auth-story">
        <Brand />
        <div className="auth-story-content">
          <span className="eyebrow light">A LITTLE CLARITY. A LOT LESS BACK-AND-FORTH.</span>
          <h1>
            Good support
            <br />
            starts here.
          </h1>
          <p>A shared place for questions, conversations, and getting things sorted.</p>
          <div className="story-flow">
            <div>
              <span>
                <MessageSquare size={20} />
              </span>
              <section>
                <strong>Tell us what’s happening</strong>
                <p>One ticket. All the context.</p>
              </section>
              <Check size={17} />
            </div>
            <div>
              <span>
                <ShieldCheck size={20} />
              </span>
              <section>
                <strong>Stay in the loop</strong>
                <p>Updates from the people helping you.</p>
              </section>
              <Check size={17} />
            </div>
            <div>
              <span>
                <CircleCheck size={20} />
              </span>
              <section>
                <strong>Get back to your day</strong>
                <p>A clear path from open to resolved.</p>
              </section>
              <Check size={17} />
            </div>
          </div>
        </div>
        <p className="story-footer">A more thoughtful way to work through requests.</p>
      </section>
      <section className="auth-form-side">
        <div className="auth-mobile-brand">
          <Brand />
        </div>
        <div className="auth-form-wrap">
          <span className="eyebrow">YOUR SUPPORT WORKSPACE</span>
          <h2>{register ? 'Let’s get you set up.' : 'Welcome back.'}</h2>
          <p className="muted">
            {register
              ? 'Create an account to submit and track your requests.'
              : 'Sign in to pick up where you left off.'}
          </p>
          {notice && (
            <div className="info-notice" role="status">
              {notice}
            </div>
          )}
          <ErrorNotice message={error} />
          <form onSubmit={submit} key={register ? 'register' : 'login'}>
            {register && (
              <label>
                Full name
                <input
                  name="name"
                  autoComplete="name"
                  placeholder="Your full name"
                  minLength={2}
                  maxLength={80}
                  required
                />
              </label>
            )}
            <label>
              Email address
              <input
                type="email"
                name="email"
                autoComplete="email"
                placeholder="you@example.com"
                maxLength={254}
                required
              />
            </label>
            <label>
              Password
              <div className="password-field">
                <input
                  type={visible ? 'text' : 'password'}
                  name="password"
                  autoComplete={register ? 'new-password' : 'current-password'}
                  placeholder={register ? 'At least 10 characters' : 'Enter your password'}
                  minLength={register ? 10 : 1}
                  maxLength={72}
                  required
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </label>
            {register && (
              <p className="field-hint">Use 10–72 characters. New accounts have user access.</p>
            )}
            <button className="button primary full" disabled={busy}>
              {busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}
            </button>
          </form>
          <p className="auth-switch">
            {register ? 'Already have an account?' : 'New to Support Desk?'}{' '}
            <button
              className="text-button"
              onClick={() => {
                setRegister(!register);
                setError('');
              }}
            >
              {register ? 'Sign in' : 'Create an account'}
            </button>
          </p>
          <div className="auth-security">
            <ShieldCheck size={16} />
            <span>Your requests are visible to you and the support team.</span>
          </div>
        </div>
        <footer>
          Support Desk <span>Simple. Organized. Human.</span>
        </footer>
      </section>
    </main>
  );
}
