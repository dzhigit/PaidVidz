import { useEffect, useState, type FormEvent } from 'react';

type Viewer = {
  id: string;
  name: string;
  country: string;
  gender: number;
  coins: number;
};

type Campaign = {
  id: string;
  advertiserId: string;
  title: string;
  videoId: string;
  targetCountry: string;
  targetGender: number;
  impressionsOrdered: number;
  impressionsServed: number;
  priceTokenMicro: number;
  paymentStatus: string;
  status: string;
  createdAt: number;
  updatedAt: number;
};

type Payment = {
  id: string;
  campaignId: string;
  token: string;
  amountMicro: number;
  sender: string;
  recipient: string;
  txHash: string;
  confirmations: number;
  status: string;
  createdAt: number;
};

type Ad = {
  campaignId: string;
  title: string;
  videoId: string;
  videoTitle: string;
  videoFile: string;
  targetCountry: string;
  targetGender: number;
  impressionsOrdered: number;
  impressionsServed: number;
  priceTokenMicro: number;
};

type ApiResponse<T> = T & { error?: string; message?: string };

const countries = [
  { value: 'ALL', label: 'Все страны' },
  { value: 'US', label: 'США' },
  { value: 'GB', label: 'Великобритания' },
  { value: 'DE', label: 'Германия' },
  { value: 'FR', label: 'Франция' },
  { value: 'RU', label: 'Россия' },
  { value: 'TR', label: 'Турция' },
  { value: 'KZ', label: 'Казахстан' },
  { value: 'UA', label: 'Украина' },
];

const genders = [
  { value: 0, label: 'Все' },
  { value: 1, label: 'Мужчины' },
  { value: 2, label: 'Женщины' },
];

const videos = [
  { id: 'ad-1', title: 'Demo ad 1' },
  { id: 'ad-2', title: 'Demo ad 2' },
  { id: 'ad-3', title: 'Demo ad 3' },
];

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await response.json().catch(() => null)) as ApiResponse<T> | null;
  if (!response.ok) {
    throw new Error(data?.error ?? data?.message ?? `HTTP ${response.status}`);
  }
  return data as T;
}

function formatNumber(value: number): string {
  return value.toLocaleString('en-US');
}

function formatToken(micro: number): string {
  const value = micro / 1_000_000;
  return value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '') || '0';
}

function genderLabel(value: number): string {
  return genders.find((item) => item.value === value)?.label ?? String(value);
}

function countryLabel(value: string): string {
  return countries.find((item) => item.value === value)?.label ?? value;
}

function CabinetApp({ advertiserAddress }: { advertiserAddress: string }) {
  const [tab, setTab] = useState<'cabinet' | 'tv'>('cabinet');
  const [viewers, setViewers] = useState<Viewer[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [selectedViewerId, setSelectedViewerId] = useState('');
  const [activeAds, setActiveAds] = useState<Ad[]>([]);
  const [index, setIndex] = useState(0);
  const [loadingAds, setLoadingAds] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const [title, setTitle] = useState('Demo launch');
  const [videoId, setVideoId] = useState('ad-1');
  const [targetCountry, setTargetCountry] = useState('US');
  const [targetGender, setTargetGender] = useState(1);
  const [impressions, setImpressions] = useState(1000);

  const [pendingCampaign, setPendingCampaign] = useState<Campaign | null>(null);
  const [paymentResult, setPaymentResult] = useState<{ campaign: Campaign; payment: Payment } | null>(null);

  const [txHash, setTxHash] = useState('');
  const [sender, setSender] = useState('0xDemoSender');
  const [recipient, setRecipient] = useState('0xDemoRecipientCabinet');
  const [amountMicro, setAmountMicro] = useState(1_000_000);
  const [confirmations, setConfirmations] = useState(12);

  const selectedViewer = viewers.find((viewer) => viewer.id === selectedViewerId) ?? viewers[0];
  const currentAd = activeAds[index] ?? activeAds[0] ?? null;
  const pendingPrice = pendingCampaign ? pendingCampaign.priceTokenMicro : 0;

  async function loadViewers() {
    try {
      const data = await api<{ viewers: Viewer[] }>('/api/viewers');
      setViewers(data.viewers);
      if (data.viewers[0] && !selectedViewerId) {
        setSelectedViewerId(data.viewers[0].id);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load viewers');
    }
  }

  async function loadCampaigns() {
    try {
      const data = await api<{ campaigns: Campaign[] }>(`/api/campaigns?advertiserId=${encodeURIComponent(advertiserAddress)}`);
      setCampaigns(data.campaigns);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load campaigns');
    }
  }

  async function loadActiveAds() {
    if (!selectedViewerId) return;
    setLoadingAds(true);
    try {
      const data = await api<{ ads: Ad[] }>(`/api/ads/active?viewerId=${encodeURIComponent(selectedViewerId)}`);
      setActiveAds(data.ads);
      setIndex(0);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load active ads');
    } finally {
      setLoadingAds(false);
    }
  }

  useEffect(() => {
    void loadViewers();
    void loadCampaigns();
  }, []);

  useEffect(() => {
    void loadActiveAds();
  }, [selectedViewerId]);

  async function handleCreateCampaign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    setPaymentResult(null);
    try {
      const data = await api<{ campaign: Campaign }>('/api/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          advertiserId: advertiserAddress,
          title,
          videoId,
          targetCountry,
          targetGender,
          impressions,
        }),
      });
      setPendingCampaign(data.campaign);
      setAmountMicro(data.campaign.priceTokenMicro);
      setTxHash(`demo_${Date.now()}`);
      setNotice('Campaign created. Pay it with the demo crypto gate below.');
      await loadCampaigns();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create campaign');
    } finally {
      setBusy(false);
    }
  }

  async function handlePay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pendingCampaign) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await api<{ campaign: Campaign; payment: Payment }>('/api/payments/demo', {
        method: 'POST',
        body: JSON.stringify({
          campaignId: pendingCampaign.id,
          token: 'DEMO',
          amountMicro,
          sender,
          recipient,
          txHash,
          confirmations,
        }),
      });
      setPaymentResult(data);
      setPendingCampaign(null);
      setNotice('Demo payment accepted. Campaign is active.');
      await loadCampaigns();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Demo payment failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleImpression() {
    if (!currentAd || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api<{
        counted: boolean;
        reason?: string;
        coins: number;
      }>('/api/ads/impression', {
        method: 'POST',
        body: JSON.stringify({
          campaignId: currentAd.campaignId,
          viewerId: selectedViewerId,
        }),
      });
      if (result.counted) {
        setNotice(`Impression counted. +1 coin. Balance: ${formatNumber(result.coins)}`);
      } else {
        setNotice('This video was already shown to this viewer. No coin awarded.');
      }
      setViewers((current) =>
        current.map((viewer) =>
          viewer.id === selectedViewerId ? { ...viewer, coins: result.coins } : viewer,
        ),
      );
      await loadActiveAds();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impression failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">AC</div>
          <div>
            <h1>PaidVidz</h1>
            <p>Advertising campaigns for the ZeroMiner audience</p>
          </div>
        </div>
        <div className="topbar-meta">
          <span className="pill">Advertiser cabinet</span>
          <span className="pill subtle mono">{advertiserAddress.slice(0, 8)}…{advertiserAddress.slice(-6)}</span>
        </div>
      </header>

      <nav className="tabs" aria-label="Sections">
        <button
          type="button"
          className={tab === 'cabinet' ? 'tab active' : 'tab'}
          onClick={() => setTab('cabinet')}
        >
          Advertiser cabinet
        </button>
        <button
          type="button"
          className={tab === 'tv' ? 'tab active' : 'tab'}
          onClick={() => setTab('tv')}
        >
          TV / unique impressions
        </button>
      </nav>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <main>
        {tab === 'cabinet' ? (
          <section className="layout">
            <div className="panel">
              <h2>Create campaign</h2>
              <p className="muted">
                Targeting is country + gender. The campaign waits for a demo payment before it goes live.
              </p>

              <form className="stack" onSubmit={handleCreateCampaign}>
                <label className="field">
                  <span>Campaign name</span>
                  <input
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    maxLength={80}
                    required
                  />
                </label>

                <div className="grid two">
                  <label className="field">
                    <span>Video</span>
                    <select value={videoId} onChange={(event) => setVideoId(event.target.value)}>
                      {videos.map((video) => (
                        <option key={video.id} value={video.id}>
                          {video.title}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Target country</span>
                    <select
                      value={targetCountry}
                      onChange={(event) => setTargetCountry(event.target.value)}
                    >
                      {countries.map((country) => (
                        <option key={country.value} value={country.value}>
                          {country.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Target gender</span>
                    <select
                      value={targetGender}
                      onChange={(event) => setTargetGender(Number(event.target.value))}
                    >
                      {genders.map((gender) => (
                        <option key={gender.value} value={gender.value}>
                          {gender.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Impression plan</span>
                    <select
                      value={impressions}
                      onChange={(event) => setImpressions(Number(event.target.value))}
                    >
                      {[1000, 2500, 5000, 10000].map((plan) => (
                        <option key={plan} value={plan}>
                          {formatNumber(plan)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="price-line">
                  <span>Price</span>
                  <strong>
                    {formatToken(impressions * 1000)} DEMO · {formatNumber(impressions)} impressions
                  </strong>
                </div>

                <button type="submit" className="primary" disabled={busy}>
                  {busy ? 'Creating…' : 'Create campaign'}
                </button>
              </form>
            </div>

            <div className="stack">
              {pendingCampaign && (
                <div className="panel payment-panel">
                  <h2>Crypto gate · demo</h2>
                  <p className="muted">
                    This is a local simulation. It does not touch a real chain or real funds. It
                    stores the supplied transaction data so the real indexer can be connected later.
                  </p>

                  <div className="ticket">
                    <span>{pendingCampaign.title}</span>
                    <strong>{formatToken(pendingPrice)} DEMO</strong>
                    <small>
                      {pendingCampaign.impressionsOrdered} impressions · {countryLabel(
                        pendingCampaign.targetCountry,
                      )}{' '}
                      · {genderLabel(pendingCampaign.targetGender)}
                    </small>
                  </div>

                  <form className="stack" onSubmit={handlePay}>
                    <div className="grid two">
                      <label className="field">
                        <span>Token</span>
                        <input value="DEMO" readOnly />
                      </label>
                      <label className="field">
                        <span>Amount (1/1,000,000 token)</span>
                        <input
                          type="number"
                          min={pendingPrice}
                          step={1}
                          value={amountMicro}
                          onChange={(event) => setAmountMicro(Number(event.target.value))}
                          required
                        />
                      </label>
                      <label className="field">
                        <span>Sender</span>
                        <input value={sender} onChange={(event) => setSender(event.target.value)} />
                      </label>
                      <label className="field">
                        <span>Recipient</span>
                        <input
                          value={recipient}
                          onChange={(event) => setRecipient(event.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span>Tx hash</span>
                        <input
                          value={txHash}
                          onChange={(event) => setTxHash(event.target.value)}
                          required
                        />
                      </label>
                      <label className="field">
                        <span>Confirmations</span>
                        <input
                          type="number"
                          min={1}
                          value={confirmations}
                          onChange={(event) => setConfirmations(Number(event.target.value))}
                          required
                        />
                      </label>
                    </div>

                    <button type="submit" className="primary" disabled={busy}>
                      {busy ? 'Verifying demo tx…' : 'Simulate crypto payment'}
                    </button>
                  </form>
                </div>
              )}

              {paymentResult && (
                <div className="panel">
                  <h2>Transaction data</h2>
                  <dl className="data-list">
                    <div><dt>Campaign</dt><dd>{paymentResult.campaign.title}</dd></div>
                    <div><dt>Token</dt><dd>{paymentResult.payment.token}</dd></div>
                    <div><dt>Amount</dt><dd>{formatToken(paymentResult.payment.amountMicro)} DEMO</dd></div>
                    <div><dt>Sender</dt><dd className="mono">{paymentResult.payment.sender}</dd></div>
                    <div><dt>Recipient</dt><dd className="mono">{paymentResult.payment.recipient}</dd></div>
                    <div><dt>Tx hash</dt><dd className="mono break">{paymentResult.payment.txHash}</dd></div>
                    <div><dt>Confirmations</dt><dd>{paymentResult.payment.confirmations}</dd></div>
                    <div><dt>Status</dt><dd>{paymentResult.payment.status}</dd></div>
                  </dl>
                </div>
              )}

              <div className="panel">
                <div className="panel-heading">
                  <h2>Orders</h2>
                  <span className="muted">{campaigns.length} total</span>
                </div>

                {campaigns.length === 0 ? (
                  <p className="muted">No campaigns yet.</p>
                ) : (
                  <div className="orders">
                    {campaigns.map((campaign) => (
                      <article className="order" key={campaign.id}>
                        <div className="order-top">
                          <div>
                            <h3>{campaign.title}</h3>
                            <p className="muted">
                              {formatToken(campaign.priceTokenMicro)} DEMO ·{' '}
                              {formatNumber(campaign.impressionsOrdered)} impressions
                            </p>
                          </div>
                          <span className={`status ${campaign.status}`}>{campaign.status}</span>
                        </div>
                        <div className="order-meta">
                          <span>Target: {countryLabel(campaign.targetCountry)} · {genderLabel(campaign.targetGender)}</span>
                          <span>
                            Served: {formatNumber(campaign.impressionsServed)} /{' '}
                            {formatNumber(campaign.impressionsOrdered)}
                          </span>
                          <span>Payment: {campaign.paymentStatus}</span>
                        </div>
                        <div className="order-actions">
                          <button
                            type="button"
                            className="secondary"
                            disabled={campaign.status !== 'pending_payment' || busy}
                            onClick={() => {
                              setPendingCampaign(campaign);
                              setAmountMicro(campaign.priceTokenMicro);
                              setTxHash(`demo_${Date.now()}`);
                              setPaymentResult(null);
                              setNotice('');
                              setError('');
                            }}
                          >
                            Pay with demo crypto
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        ) : (
          <section className="tv-layout">
            <div className="panel tv-panel">
              <div className="panel-heading">
                <div>
                  <h2>TV</h2>
                  <p className="muted">
                    Unique rule: one viewer cannot see the same video twice. Completing a 25-second
                    view awards 1 coin.
                  </p>
                </div>
                <label className="field compact">
                  <span>Viewer profile</span>
                  <select
                    value={selectedViewerId}
                    onChange={(event) => setSelectedViewerId(event.target.value)}
                  >
                    {viewers.map((viewer) => (
                      <option key={viewer.id} value={viewer.id}>
                        {viewer.name} · {viewer.country} · {genderLabel(viewer.gender)} ·{' '}
                        {formatNumber(viewer.coins)} coins
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {loadingAds ? (
                <p className="muted">Loading eligible ads…</p>
              ) : currentAd ? (
                <div className="player-wrap">
                  <video
                    key={currentAd.campaignId}
                    className="player"
                    src={currentAd.videoFile}
                    controls
                    muted
                    playsInline
                    autoPlay
                    onEnded={handleImpression}
                  />
                  <div className="player-overlay">
                    <span>{currentAd.title}</span>
                    <span>
                      {countryLabel(currentAd.targetCountry)} · {genderLabel(currentAd.targetGender)} ·{' '}
                      {formatNumber(currentAd.impressionsServed)} /{' '}
                      {formatNumber(currentAd.impressionsOrdered)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="empty">
                  <h3>No eligible ads</h3>
                  <p className="muted">
                    Create and activate a campaign, or switch viewer profile. This demo uses unique
                    viewer + video pairs.
                  </p>
                </div>
              )}

              <div className="tv-footer">
                <div>
                  <strong>{formatNumber(selectedViewer?.coins ?? 0)} coins</strong>
                  <span className="muted"> wallet balance</span>
                </div>
                <div className="muted">
                  {currentAd
                    ? `${formatNumber(currentAd.impressionsServed)} / ${formatNumber(
                        currentAd.impressionsOrdered,
                      )} served`
                    : 'No campaign active for this profile'}
                </div>
              </div>
            </div>

            <aside className="panel side-panel">
              <h2>Targeting preview</h2>
              <dl className="data-list">
                <div><dt>Viewer</dt><dd>{selectedViewer?.name ?? '—'}</dd></div>
                <div><dt>Country</dt><dd>{selectedViewer?.country ?? '—'}</dd></div>
                <div><dt>Gender</dt><dd>{selectedViewer ? genderLabel(selectedViewer.gender) : '—'}</dd></div>
                <div><dt>Coins</dt><dd>{formatNumber(selectedViewer?.coins ?? 0)}</dd></div>
              </dl>

              <h2>Active rule</h2>
              <p className="muted">
                Ads are selected server-side: country and gender must match, campaign must be active,
                remaining impressions greater than 0, and the viewer must not have an impression for that video.
              </p>

              <h2>Next</h2>
              <ol className="next-list">
                {activeAds.slice(0, 5).map((ad, adIndex) => (
                  <li key={ad.campaignId}>
                    <span>{ad.title}</span>
                    <span className="muted">
                      {countryLabel(ad.targetCountry)} · {genderLabel(ad.targetGender)}
                      {adIndex === index ? ' · now' : ''}
                    </span>
                  </li>
                ))}
              </ol>
            </aside>
          </section>
        )}
      </main>

      <footer className="footer">
        <span>Demo build: fake DB, fake DEMO token, no real payments.</span>
        <span>React + TypeScript · local libSQL file · API on :3001</span>
      </footer>
    </div>
  );
}

type WalletSession = {
  address: string;
  network: 'mainnet' | 'testnet';
  chain: 'ZeroChain';
};

type WalletBridgeResponse = {
  type: 'ALTYNZ_WALLET_RESPONSE';
  version: 1;
  requestId: string;
  ok: boolean;
  session?: WalletSession;
  error?: string;
};

const WALLET_ORIGIN = import.meta.env.VITE_ZEROCHAIN_WALLET_ORIGIN || 'https://altynz.cc';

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

  useEffect(() => {
    if (!requestId) return;
    const handleMessage = (event: MessageEvent<WalletBridgeResponse>) => {
      if (event.source !== window.opener || event.origin !== WALLET_ORIGIN) return;
      const data = event.data;
      if (!data || data.type !== 'ALTYNZ_WALLET_RESPONSE' || data.version !== 1 || data.requestId !== requestId) return;
      setConnecting(false);
      setRequestId('');
      if (!data.ok || !data.session?.address || data.session.chain !== 'ZeroChain') {
        setError(data.error || 'AltynZ wallet did not authorize this session.');
        return;
      }
      setSession(data.session);
      setError('');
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
