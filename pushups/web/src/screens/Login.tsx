import { useEffect, useRef, useState } from 'react';
import { config, type Api, type TelegramUser } from '../lib/api';

declare global { interface Window { onTelegramAuth?: (user: TelegramUser) => void } }

export function Login({ api, invite, onSignedIn, error }: {
  api: Api; invite: string | null; onSignedIn: () => Promise<void>; error: string | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(error);

  useEffect(() => {
    if (api.mode !== 'live' || !config.telegramBot || !box.current) return;
    window.onTelegramAuth = async (user) => {
      setBusy(true); setProblem(null);
      try { await api.signInWithTelegram(user, invite); await onSignedIn(); }
      catch (e) { setProblem(e instanceof Error ? e.message : String(e)); }
      finally { setBusy(false); }
    };
    const s = document.createElement('script');
    s.src = 'https://telegram.org/js/telegram-widget.js?22';
    s.async = true;
    s.setAttribute('data-telegram-login', config.telegramBot);
    s.setAttribute('data-size', 'large');
    s.setAttribute('data-radius', '12');
    s.setAttribute('data-onauth', 'onTelegramAuth(user)');
    box.current.innerHTML = '';
    box.current.appendChild(s);
    return () => { delete window.onTelegramAuth; };
  }, [api, invite, onSignedIn]);

  return (
    <div className="center">
      <div style={{ fontFamily: 'Unbounded, sans-serif', fontSize: 28, fontWeight: 700 }}>Віджимання</div>
      <p className="muted" style={{ maxWidth: 320, fontSize: 15 }}>
        Спільний рахунок нашої групи: хто скільки зробив цього місяця.
      </p>
      {invite
        ? <div className="msg ok">Ви маєте запрошення. Увійдіть через Telegram, щоб приєднатися.</div>
        : <div className="muted">Новим учасникам потрібне посилання-запрошення від адміна.</div>}

      {api.mode === 'demo' && (
        <button className="btn primary" onClick={() => api.signInWithTelegram({ id: 0, auth_date: 0, hash: '' }, null).then(onSignedIn)}>
          Увійти в демо
        </button>
      )}
      {api.mode === 'live' && !config.telegramBot && (
        <div className="msg err">Не задано VITE_TELEGRAM_BOT — кнопка входу не може з'явитися.</div>
      )}
      <div ref={box} aria-busy={busy} />
      {busy && <div className="muted">Входимо…</div>}
      {problem && <div className="msg err" role="alert">{problem}</div>}
    </div>
  );
}
