import { useEffect, useState, type FormEvent } from 'react';

type AdvertiserOrder = {
  id: string;
  videoId: string;
  title: string;
  videoUrl: string;
  providerVideoId: string;
  placement: string;
  impressionsOrdered: number;
  impressionsServed: number;
  orderStatus: string;
  videoStatus: string;
  paymentStatus: string;
  priceMinor: number;
  currency: string;
  createdAt: number;
};

type ApiResponse<T> = T & { error?: string; message?: string };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = (await response.json().catch(() => null)) as ApiResponse<T> | null;
  if (!response.ok) throw new Error(data?.error ?? data?.message ?? `HTTP ${response.status}`);
  return data as T;
}

function numberLabel(value: number): string {
  return value.toLocaleString('en-US');
}

function moneyLabel(minor: number, currency: string): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100);
}

function orderStatusLabel(order: AdvertiserOrder): string {
  if (order.videoStatus === 'pending_review') return 'Moderation';
  if (order.paymentStatus === 'confirmed' && order.orderStatus === 'active') return 'Active';
  if (order.paymentStatus === 'pending') return 'Awaiting payment';
  return order.orderStatus;
}

function CabinetApp({ advertiserAddress }: { advertiserAddress: string }) {
  const [orders, setOrders] = useState<AdvertiserOrder[]>([]);
  const [title, setTitle] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [impressions, setImpressions] = useState(1000);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadOrders() {
    setLoading(true);
    try {
      const data = await api<{ orders: AdvertiserOrder[] }>(
        `/api/advertiser/orders`,
      );
      setOrders(data.orders);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load orders');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadOrders(); }, [advertiserAddress]);

  async function createOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const idempotencyKey = globalThis.crypto?.randomUUID?.()
        ?? `pv-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const result = await api<{ order: AdvertiserOrder; reused: boolean }>('/api/advertiser/orders', {
        method: 'POST',
        body: JSON.stringify({ title, videoUrl, impressions, idempotencyKey }),
      });
      setNotice(result.reused ? 'This order was already submitted.' : 'Order submitted. It is now waiting for moderation and payment verification.');
      setTitle('');
      setVideoUrl('');
      await loadOrders();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit order');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">PV</div>
          <div><h1>PaidVidz</h1><p>Advertising campaigns for the ZeroMiner audience</p></div>
        </div>
        <div className="topbar-meta">
          <span className="pill">Advertiser cabinet</span>
          <span className="pill subtle mono">{advertiserAddress.slice(0, 9)}…{advertiserAddress.slice(-6)}</span>
        </div>
      </header>

      {error && <div className="alert error" role="alert">{error}</div>}
      {notice && <div className="alert success" role="status">{notice}</div>}

      <main className="layout">
        <section className="panel">
          <h2>Create video campaign</h2>
          <p className="muted">Submit a YouTube video for placement in ZeroMiner Subway Runner. Every order enters moderation before publication.</p>
          <form className="stack" onSubmit={createOrder}>
            <label className="field">
              <span>Campaign name</span>
              <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} placeholder="My campaign" required />
            </label>
            <label className="field">
              <span>YouTube video URL</span>
              <input value={videoUrl} onChange={(event) => setVideoUrl(event.target.value)} placeholder="https://youtube.com/shorts/…" required />
            </label>
            <label className="field">
              <span>Impression package</span>
              <select value={impressions} onChange={(event) => setImpressions(Number(event.target.value))}>
                {[1000, 2500, 5000, 10000].map((value) => <option key={value} value={value}>{numberLabel(value)} impressions</option>)}
              </select>
            </label>
            <div className="price-line">
              <span>Placement</span>
              <strong>Subway Runner · Shorts</strong>
            </div>
            <button className="primary" type="submit" disabled={busy}>
              {busy ? 'Submitting…' : 'Submit campaign'}
            </button>
          </form>
          <p className="muted" style={{ marginTop: 16 }}>
            Payment is not collected by this form. The order stays inactive until the Altynka payment is verified on-chain and the video is approved.
          </p>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <h2>Your orders</h2>
            <button type="button" className="secondary" onClick={() => void loadOrders()} disabled={loading}>Refresh</button>
          </div>
          {loading ? <p className="muted">Loading orders…</p> : orders.length === 0 ? (
            <div className="empty"><h3>No campaigns yet</h3><p className="muted">Your submitted campaigns will appear here.</p></div>
          ) : (
            <div className="orders">
              {orders.map((order) => (
                <article className="order" key={order.id}>
                  <div className="order-top">
                    <div><h3>{order.title}</h3><p className="muted">{numberLabel(order.impressionsOrdered)} impressions · {order.placement}</p></div>
                    <span className={`status ${order.orderStatus}`}>{orderStatusLabel(order)}</span>
                  </div>
                  <div className="order-meta">
                    <span>Delivered: {numberLabel(order.impressionsServed)} / {numberLabel(order.impressionsOrdered)}</span>
                    <span>Payment: {order.paymentStatus}</span>
                    {order.priceMinor > 0 && <span>Price: {moneyLabel(order.priceMinor, order.currency)}</span>}
                  </div>
                  <a className="order-video-link" href={`https://www.youtube.com/watch?v=${order.providerVideoId}`} target="_blank" rel="noreferrer">Open submitted video ↗</a>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>
      <footer className="footer">
        <span>PaidVidz · ZeroMiner advertising</span>
        <span>Campaigns are moderated before going live</span>
      </footer>
    </div>
  );
}

type WalletSession = {
  address: string;
  network: string;
  chain: string;
};

type WalletAuthChallenge = {
  audience: string;
  origin: string;
  chain: string;
  network: string;
  address: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
  message: string;
};

type WalletBridgeResponse = {
  type: 'ALTYNZ_WALLET_RESPONSE';
  version: 1;
  requestId: string;
  ok: boolean;
  session?: WalletSession;
  address?: string;
  network?: string;
  chain?: string;
  publicKey?: string;
  signature?: string;
  pubkey?: string;
  error?: string;
};

const WALLET_ORIGIN = import.meta.env.VITE_ZEROCHAIN_WALLET_ORIGIN || 'https://altynz.cc';

function requestWalletChallengeSignature(challenge: WalletAuthChallenge): Promise<Pick<WalletBridgeResponse, 'address' | 'network' | 'chain' | 'signature' | 'pubkey' | 'publicKey'>> {
  const target = window.opener;
  if (!target || target.closed) return Promise.reject(new Error('Open PaidVidz from the AltynZ wallet to sign in.'));
  const id = globalThis.crypto?.randomUUID?.()
    ?? `paidvidz-sign-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.removeEventListener('message', handleMessage);
      window.clearTimeout(timeout);
    };
    const handleMessage = (event: MessageEvent<WalletBridgeResponse>) => {
      if (event.source !== target || event.origin !== WALLET_ORIGIN) return;
      const data = event.data;
      if (!data || data.type !== 'ALTYNZ_WALLET_RESPONSE' || data.version !== 1 || data.requestId !== id) return;
      cleanup();
      if (!data.ok) {
        reject(new Error(data.error || 'Wallet signature request was rejected.'));
        return;
      }
      const publicKey = data.publicKey || data.pubkey;
      if (data.address !== challenge.address || data.network !== challenge.network
        || data.chain !== challenge.chain || !data.signature || !publicKey) {
        reject(new Error('The wallet returned an invalid challenge signature.'));
        return;
      }
      resolve({ address: data.address, network: data.network, chain: data.chain, signature: data.signature, pubkey: data.pubkey || publicKey, publicKey });
    };
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error('Wallet signature request timed out. Try again from the wallet.'));
    }, 15_000);

    window.addEventListener('message', handleMessage);
    try {
      target.postMessage({
        type: 'ALTYNZ_WALLET_REQUEST',
        version: 1,
        requestId: id,
        method: 'signChallenge',
        challenge,
      }, WALLET_ORIGIN);
    } catch {
      cleanup();
      reject(new Error('Could not send the signature request to AltynZ wallet.'));
    }
  });
}

function LandingPage({
  onConnect,
  connecting,
  error,
}: {
  onConnect: () => void;
  connecting: boolean;
  error: string;
}) {
  return (
    <div className="landing">
      <header className="landing-nav">
        <a className="landing-brand" href="/" aria-label="PaidVidz home">
          <span className="landing-mark">PV</span>
          <span>PaidVidz</span>
        </a>
        <span className="landing-network">POWERED BY ZEROCHAIN</span>
      </header>

      <main className="landing-main">
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow"><span className="eyebrow-dot" /> ADVERTISING FOR THE ZERO MINER ECOSYSTEM</span>
            <h1>Your video.<br /><span>Your audience.</span></h1>
            <p className="hero-description">
              Launch video campaigns and reach the ZeroMiner community through Subway Runner.
              Create an order, pay with Altynka and follow every impression from one simple cabinet.
            </p>
            <button className="connect-button" type="button" onClick={onConnect} disabled={connecting}>
              <span>{connecting ? 'Connecting to AltynZ…' : 'Sign in with AltynZ'}</span>
              <span aria-hidden="true">↗</span>
            </button>
            {error && <p className="connect-error" role="alert">{error}</p>}
            <p className="connect-hint">Connect using your unlocked ZeroMiner wallet. No separate account required.</p>
          </div>

          <div className="hero-visual" aria-hidden="true">
            <div className="visual-glow" />
            <div className="video-card">
              <div className="video-screen">
                <div className="screen-grid" />
                <div className="play-button">▶</div>
                <span className="screen-label">YOUR CAMPAIGN</span>
                <span className="screen-time">00:25</span>
              </div>
              <div className="video-card-footer">
                <div><span className="mini-label">CAMPAIGN REACH</span><strong>10,000 <small>views</small></strong></div>
                <span className="live-indicator">● LIVE</span>
              </div>
            </div>
            <div className="float-chip chip-top"><span className="chip-icon">↗</span><span><b>Subway Runner</b><small>In-game video placement</small></span></div>
            <div className="float-chip chip-bottom"><span className="coin-icon">Z</span><span><b>Altynka</b><small>Native campaign payments</small></span></div>
          </div>
        </section>

        <section className="how-section">
          <div className="section-heading"><span className="eyebrow">HOW IT WORKS</span><h2>From campaign to audience.</h2></div>
          <div className="steps-grid">
            <article className="step-card"><span className="step-number">01</span><h3>Create a campaign</h3><p>Add your video, choose your audience and set the number of impressions.</p></article>
            <article className="step-card"><span className="step-number">02</span><h3>Pay with Altynka</h3><p>Fund your order with Altynka tokens through your ZeroMiner wallet.</p></article>
            <article className="step-card"><span className="step-number">03</span><h3>Reach players</h3><p>Your approved video becomes available in Subway Runner. Track delivery in your cabinet.</p></article>
          </div>
        </section>
      </main>
      <footer className="landing-footer"><span>PAIDVIDZ · ALTYNGROUP</span><span>Built for the ZeroMiner ecosystem</span></footer>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState<WalletSession | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState('');
  const [requestId, setRequestId] = useState('');

  async function authenticateWalletSession(walletSession: WalletSession) {
    setConnecting(true);
    setError('');
    try {
      const challengeResponse = await fetch('/api/auth/challenge', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(walletSession),
      });
      const challengeData = await challengeResponse.json() as { challenge?: WalletAuthChallenge; error?: string };
      if (!challengeResponse.ok || !challengeData.challenge) {
        throw new Error(challengeData.error || 'Could not create a wallet authentication challenge.');
      }

      const proof = await requestWalletChallengeSignature(challengeData.challenge);
      const verifyResponse = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          challenge: challengeData.challenge,
          signature: proof.signature,
          pubkey: proof.pubkey,
          publicKey: proof.publicKey || proof.pubkey,
        }),
      });
      const verifyData = await verifyResponse.json() as { session?: WalletSession; error?: string };
      if (!verifyResponse.ok || !verifyData.session) {
        throw new Error(verifyData.error || 'Wallet ownership verification failed.');
      }
      if (verifyData.session.address !== walletSession.address
        || verifyData.session.network !== walletSession.network
        || verifyData.session.chain !== walletSession.chain) {
        throw new Error('The server returned a different wallet session.');
      }
      setSession(verifyData.session);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Wallet authentication failed.');
    } finally {
      setConnecting(false);
    }
  }

  useEffect(() => {
    let active = true;
    void fetch('/api/auth/session', { credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) return null;
        const data = await response.json() as { session?: WalletSession | null };
        return data.session ?? null;
      })
      .then((savedSession) => {
        if (active && savedSession?.address && savedSession.chain) setSession(savedSession);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!requestId) return;
    const handleMessage = (event: MessageEvent<WalletBridgeResponse>) => {
      if (event.source !== window.opener || event.origin !== WALLET_ORIGIN) return;
      const data = event.data;
      if (!data || data.type !== 'ALTYNZ_WALLET_RESPONSE' || data.version !== 1 || data.requestId !== requestId) return;
      setRequestId('');
      if (!data.ok || !data.session?.address || !data.session.chain) {
        setConnecting(false);
        setError(data.error || 'AltynZ wallet did not authorize this session.');
        return;
      }
      void authenticateWalletSession(data.session);
    };
    window.addEventListener('message', handleMessage);
    const timeout = window.setTimeout(() => {
      setConnecting(false);
      setRequestId('');
      setError('No response from ZeroMiner. Open PaidVidz from your wallet and try again.');
    }, 15000);
    return () => {
      window.removeEventListener('message', handleMessage);
      window.clearTimeout(timeout);
    };
  }, [requestId]);

  function connectWallet() {
    setError('');
    if (!window.opener || window.opener === window) {
      setError('Please open PaidVidz from the ZeroMiner wallet to connect securely.');
      return;
    }
    const id = globalThis.crypto?.randomUUID?.() ?? `paidvidz-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setRequestId(id);
    setConnecting(true);
    window.opener.postMessage({
      type: 'ALTYNZ_WALLET_REQUEST',
      version: 1,
      requestId: id,
      method: 'getSession',
    }, WALLET_ORIGIN);
  }

  if (session) return <CabinetApp advertiserAddress={session.address} />;
  return <LandingPage onConnect={connectWallet} connecting={connecting} error={error} />;
}
