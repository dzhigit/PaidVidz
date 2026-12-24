import { useEffect, useRef, useState, type FormEvent } from 'react';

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

type CampaignEvent = {
  type: string;
  fromStatus: string | null;
  toStatus: string | null;
  actor: string;
  reason?: string | null;
  createdAt: number;
};

type ModerationCampaign = {
  orderId: string;
  videoId: string;
  title: string;
  videoUrl: string;
  providerVideoId: string;
  advertiserAddress: string;
  advertiserLabel: string;
  impressionsOrdered: number;
  priceMinor: number;
  currency: string;
  paymentStatus: string;
  submittedAt: number;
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

function CabinetApp({ advertiserAddress, onLogout }: { advertiserAddress: string; onLogout: () => Promise<void> }) {
  const [orders, setOrders] = useState<AdvertiserOrder[]>([]);
  const [title, setTitle] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [impressions, setImpressions] = useState(1000);
  const [activeView, setActiveView] = useState<'overview' | 'campaigns' | 'create' | 'payments' | 'detail' | 'moderation'>('overview');
  const [selectedOrder, setSelectedOrder] = useState<AdvertiserOrder | null>(null);
  const [campaignEvents, setCampaignEvents] = useState<CampaignEvent[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isModerator, setIsModerator] = useState(false);
  const [moderationQueue, setModerationQueue] = useState<ModerationCampaign[]>([]);
  const [moderationLoading, setModerationLoading] = useState(false);
  const [moderationBusy, setModerationBusy] = useState('');
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  async function loadOrders() {
    setLoading(true);
    setError('');
    try {
      const data = await api<{ orders: AdvertiserOrder[] }>('/api/advertiser/orders');
      setOrders(data.orders);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load campaigns');
    } finally {
      setLoading(false);
    }
  }

  async function loadModerationQueue() {
    setModerationLoading(true);
    setError('');
    try {
      const data = await api<{ campaigns: ModerationCampaign[] }>('/api/advertiser/moderation/queue');
      setModerationQueue(data.campaigns);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load moderation queue');
    } finally {
      setModerationLoading(false);
    }
  }

  async function reviewCampaign(orderId: string, decision: 'approve' | 'reject') {
    const reason = (rejectionReasons[orderId] || '').trim();
    if (decision === 'reject' && !reason) {
      setError('Add a rejection reason before rejecting this campaign.');
      return;
    }
    setModerationBusy(orderId);
    setError('');
    setNotice('');
    try {
      await api<{ ok: boolean }>(`/api/advertiser/moderation/orders/${encodeURIComponent(orderId)}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, ...(decision === 'reject' ? { reason } : {}) }),
      });
      setNotice(decision === 'approve'
        ? 'Campaign approved. It is now awaiting payment verification and is not serving yet.'
        : 'Campaign rejected. The advertiser can see the reason in campaign history.');
      setRejectionReasons((current) => ({ ...current, [orderId]: '' }));
      await Promise.all([loadModerationQueue(), loadOrders()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not review campaign');
    } finally {
      setModerationBusy('');
    }
  }

  useEffect(() => {
    void loadOrders();
    void api<{ moderator: boolean }>('/api/advertiser/moderation/session')
      .then((data) => setIsModerator(data.moderator))
      .catch(() => setIsModerator(false));
  }, [advertiserAddress]);

  async function openOrder(order: AdvertiserOrder) {
    setSelectedOrder(order);
    setCampaignEvents([]);
    setActiveView('detail');
    setDetailLoading(true);
    setError('');
    try {
      const detail = await api<{ order: AdvertiserOrder; events: CampaignEvent[] }>(`/api/advertiser/orders/${encodeURIComponent(order.id)}`);
      setSelectedOrder(detail.order);
      setCampaignEvents(detail.events);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load campaign details');
    } finally {
      setDetailLoading(false);
    }
  }

  const totalOrdered = orders.reduce((sum, order) => sum + order.impressionsOrdered, 0);
  const totalDelivered = orders.reduce((sum, order) => sum + order.impressionsServed, 0);
  const pendingOrders = orders.filter((order) => order.paymentStatus === 'pending' || order.videoStatus === 'pending_review').length;
  const totalSpend = orders.reduce((sum, order) => sum + order.priceMinor, 0);
  const estimatedPrice = impressions / 1000;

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
      setNotice(result.reused
        ? 'This campaign was already submitted.'
        : 'Campaign submitted. It is now waiting for moderation and payment verification.');
      setTitle('');
      setVideoUrl('');
      setActiveView('campaigns');
      await loadOrders();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit campaign');
    } finally {
      setBusy(false);
    }
  }

  const navigation = [
    { id: 'overview' as const, label: 'Overview', icon: '◫' },
    { id: 'campaigns' as const, label: 'Campaigns', icon: '▤' },
    { id: 'create' as const, label: 'New campaign', icon: '+' },
    { id: 'payments' as const, label: 'Payments', icon: '↗' },
    ...(isModerator ? [{ id: 'moderation' as const, label: 'Moderation', icon: '✓' }] : []),
  ];

  function campaignStatus(order: AdvertiserOrder) {
    if (order.videoStatus === 'rejected' || order.orderStatus === 'rejected') return 'Rejected';
    if (order.paymentStatus === 'confirmed' && order.orderStatus === 'active') return 'Active';
    if (order.videoStatus === 'pending_review') return 'In review';
    if (order.paymentStatus === 'pending') return 'Awaiting payment';
    if (order.orderStatus === 'completed') return 'Completed';
    return order.orderStatus.replaceAll('_', ' ');
  }

  function CampaignRows({ items }: { items: AdvertiserOrder[] }) {
    if (loading) return <div className="cabinet-empty">Loading campaigns…</div>;
    if (!items.length) return (
      <div className="cabinet-empty">
        <span className="empty-symbol">▤</span>
        <h3>No campaigns yet</h3>
        <p>Your submitted videos and delivery statistics will appear here.</p>
        <button className="cabinet-button primary" type="button" onClick={() => setActiveView('create')}>Create your first campaign</button>
      </div>
    );
    return (
      <div className="campaign-table-wrap">
        <table className="campaign-table">
          <thead><tr><th>Campaign</th><th>Status</th><th>Impressions</th><th>Delivered</th><th>Budget</th><th /></tr></thead>
          <tbody>
            {items.map((order) => (
              <tr key={order.id}>
                <td>
                  <div className="campaign-name">{order.title}</div>
                  <div className="campaign-sub">{new Date(order.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · Subway Runner</div>
                </td>
                <td><span className={`campaign-status ${order.paymentStatus === 'confirmed' && order.orderStatus === 'active' ? 'is-active' : order.videoStatus === 'rejected' ? 'is-rejected' : 'is-pending'}`}>{campaignStatus(order)}</span></td>
                <td>{numberLabel(order.impressionsOrdered)}</td>
                <td>{numberLabel(order.impressionsServed)}</td>
                <td>{moneyLabel(order.priceMinor, order.currency)}</td>
                <td>
                  <button className="table-link detail-link" type="button" onClick={() => void openOrder(order)}>Details</button>
                  <a className="table-link" href={`https://www.youtube.com/watch?v=${order.providerVideoId}`} target="_blank" rel="noreferrer">Video ↗</a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="cabinet-shell">
      <aside className="cabinet-sidebar">
        <a className="cabinet-brand" href="/" aria-label="PaidVidz">
          <span className="cabinet-brand-mark">PV</span>
          <span>PaidVidz<small>ADVERTISER PLATFORM</small></span>
        </a>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="cabinet-nav" aria-label="Main navigation">
          {navigation.map((item) => (
            <button key={item.id} type="button" className={`cabinet-nav-item ${activeView === item.id ? 'selected' : ''}`} onClick={() => { setActiveView(item.id); setError(''); setNotice(''); if (item.id === 'moderation') void loadModerationQueue(); }}>
              <span className="nav-icon">{item.icon}</span>{item.label}
              {item.id === 'campaigns' && orders.length > 0 && <span className="nav-count">{orders.length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-spacer" />
        <div className="sidebar-wallet">
          <span className="wallet-dot" />
          <div><small>CONNECTED WALLET</small><strong>{advertiserAddress.slice(0, 8)}…{advertiserAddress.slice(-6)}</strong></div>
        </div>
        <div className="sidebar-foot">POWERED BY ALTYNZ</div>
      </aside>

      <div className="cabinet-content">
        <header className="cabinet-topbar">
          <div className="breadcrumb">PaidVidz <span>/</span> Advertiser</div>
          <div className="topbar-right">
            <span className="connection-state"><i /> Session active</span>
            <button className="icon-button" type="button" onClick={() => void loadOrders()} disabled={loading} aria-label="Refresh data" title="Refresh data">↻</button>
            <div className="account-menu-wrap">
              <button
                className={accountMenuOpen ? 'account-control is-open' : 'account-control'}
                type="button"
                aria-haspopup="menu"
                aria-expanded={accountMenuOpen}
                aria-label="Open wallet account menu"
                onClick={() => setAccountMenuOpen((open) => !open)}
              >
                <span className="account-avatar">A</span>
                <span className="account-control-copy">
                  <strong>{advertiserAddress.slice(0, 8)}…{advertiserAddress.slice(-6)}</strong>
                  <small>AltynZ Wallet</small>
                </span>
                <span className="account-chevron" aria-hidden="true">⌄</span>
              </button>
              {accountMenuOpen && (
                <div className="account-dropdown" role="menu" aria-label="Wallet account">
                  <div className="account-dropdown-heading">
                    <span className="account-avatar large">A</span>
                    <span><strong>Wallet account</strong><small>Signed in to PaidVidz</small></span>
                  </div>
                  <div className="account-detail">
                    <small>WALLET ADDRESS</small>
                    <strong title={advertiserAddress}>{advertiserAddress.slice(0, 12)}…{advertiserAddress.slice(-10)}</strong>
                  </div>
                  <div className="account-detail">
                    <small>NETWORK</small>
                    <strong>ZeroChain</strong>
                  </div>
                  <button
                    className="account-signout"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      void onLogout().catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not sign out.'));
                    }}
                  >
                    <span aria-hidden="true">↪</span> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="cabinet-main">
          <div className="page-heading">
            <div>
              <div className="page-kicker">ADVERTISER WORKSPACE</div>
              <h1>{activeView === 'overview' ? 'Overview' : activeView === 'campaigns' ? 'Campaigns' : activeView === 'create' ? 'Create campaign' : activeView === 'payments' ? 'Payments' : activeView === 'moderation' ? 'Moderation queue' : selectedOrder?.title || 'Campaign details'}</h1>
              <p>{activeView === 'overview' ? 'Track your video campaigns and audience reach.' : activeView === 'campaigns' ? 'Manage submitted videos and monitor delivery.' : activeView === 'create' ? 'Set up a video placement in the AltynZ ecosystem.' : activeView === 'payments' ? 'Review campaign budgets and payment status.' : activeView === 'moderation' ? 'Review submitted creatives before payment and delivery.' : 'Review campaign status, delivery and activity history.'}</p>
            </div>
            {activeView !== 'create' && <button className="cabinet-button primary" type="button" onClick={() => { setActiveView('create'); setError(''); setNotice(''); }}>＋ New campaign</button>}
          </div>

          {error && <div className="cabinet-alert error" role="alert">{error}</div>}
          {notice && <div className="cabinet-alert success" role="status">{notice}</div>}

          {activeView === 'moderation' && isModerator && (
            <section className="cabinet-card moderation-card">
              <div className="card-heading">
                <div><h2>Pending review</h2><p>{moderationQueue.length} campaigns waiting for an operator decision</p></div>
                <button className="text-button" type="button" onClick={() => void loadModerationQueue()} disabled={moderationLoading}>Refresh queue ↻</button>
              </div>
              {moderationLoading ? <div className="cabinet-empty">Loading moderation queue…</div>
                : moderationQueue.length === 0 ? <div className="cabinet-empty"><h3>Queue is clear</h3><p>New advertiser submissions will appear here.</p></div>
                : <div className="moderation-list">
                  {moderationQueue.map((campaign) => (
                    <article className="moderation-item" key={campaign.orderId}>
                      <div className="moderation-item-heading">
                        <div><h3>{campaign.title}</h3><p>Order {campaign.orderId} · {new Date(campaign.submittedAt).toLocaleString()}</p></div>
                        <span className="campaign-status is-pending">Pending review</span>
                      </div>
                      <div className="moderation-meta">
                        <span>Advertiser <b>{campaign.advertiserAddress.slice(0, 9)}…{campaign.advertiserAddress.slice(-6)}</b></span>
                        <span>Package <b>{numberLabel(campaign.impressionsOrdered)} views</b></span>
                        <span>Order value <b>{moneyLabel(campaign.priceMinor, campaign.currency)}</b></span>
                      </div>
                      <a className="moderation-video" href={`https://www.youtube.com/watch?v=${campaign.providerVideoId}`} target="_blank" rel="noreferrer">Open submitted video ↗</a>
                      <label className="cabinet-field moderation-reason"><span>Rejection reason (required to reject)</span>
                        <textarea value={rejectionReasons[campaign.orderId] || ''} onChange={(event) => setRejectionReasons((current) => ({ ...current, [campaign.orderId]: event.target.value.slice(0, 500) }))} maxLength={500} rows={2} placeholder="Explain what needs to be changed…" />
                      </label>
                      <div className="moderation-actions">
                        <button className="cabinet-button primary" type="button" disabled={moderationBusy === campaign.orderId} onClick={() => void reviewCampaign(campaign.orderId, 'approve')}>{moderationBusy === campaign.orderId ? 'Saving…' : 'Approve campaign'}</button>
                        <button className="cabinet-button secondary" type="button" disabled={moderationBusy === campaign.orderId || !(rejectionReasons[campaign.orderId] || '').trim()} onClick={() => void reviewCampaign(campaign.orderId, 'reject')}>Reject</button>
                      </div>
                    </article>
                  ))}
                </div>}
              <p className="payment-disclaimer">Approval does not start delivery. The order remains inactive until Altynka payment is independently verified by the server.</p>
            </section>
          )}

          {activeView === 'overview' && (
            <>
              <section className="metric-grid">
                <article className="metric-card"><span>Total campaigns</span><strong>{numberLabel(orders.length)}</strong><small>All submitted campaigns</small><i>▤</i></article>
                <article className="metric-card"><span>Impressions ordered</span><strong>{numberLabel(totalOrdered)}</strong><small>Across all campaigns</small><i>◎</i></article>
                <article className="metric-card"><span>Impressions delivered</span><strong>{numberLabel(totalDelivered)}</strong><small>Verified delivery count</small><i>↗</i></article>
                <article className="metric-card"><span>Awaiting action</span><strong>{numberLabel(pendingOrders)}</strong><small>Moderation or payment pending</small><i>◷</i></article>
              </section>
              <section className="overview-grid">
                <article className="cabinet-card recent-card">
                  <div className="card-heading"><div><h2>Recent campaigns</h2><p>Your latest submitted videos</p></div><button className="text-button" type="button" onClick={() => setActiveView('campaigns')}>View all ↗</button></div>
                  <CampaignRows items={orders.slice(0, 5)} />
                </article>
                <aside className="cabinet-card quick-card">
                  <div className="card-heading"><div><h2>Start advertising</h2><p>Reach the AltynZ audience</p></div></div>
                  <div className="quick-visual"><span>PV</span><div><b>Video placements</b><small>Subway Runner · YouTube Shorts</small></div></div>
                  <div className="quick-price"><span>Starting price</span><strong>$1.00 <small>/ 1,000 views</small></strong></div>
                  <p className="quick-note">Every submission is reviewed before it can appear in the game. Payment verification is handled separately.</p>
                  <button className="cabinet-button primary full" type="button" onClick={() => setActiveView('create')}>Create campaign <span>→</span></button>
                </aside>
              </section>
            </>
          )}

          {activeView === 'campaigns' && (
            <section className="cabinet-card">
              <div className="card-heading"><div><h2>All campaigns</h2><p>{orders.length} submitted {orders.length === 1 ? 'campaign' : 'campaigns'}</p></div></div>
              <CampaignRows items={orders} />
            </section>
          )}

          {activeView === 'detail' && selectedOrder && (
            <section className="campaign-detail-grid">
              <article className="cabinet-card">
                <div className="card-heading"><div><h2>Campaign overview</h2><p>Order {selectedOrder.id}</p></div><button className="text-button" type="button" onClick={() => setActiveView('campaigns')}>← All campaigns</button></div>
                {detailLoading ? <div className="cabinet-empty">Loading campaign details…</div> : (
                  <>
                    <div className="detail-metrics">
                      <div><span>Status</span><strong>{campaignStatus(selectedOrder)}</strong></div>
                      <div><span>Ordered</span><strong>{numberLabel(selectedOrder.impressionsOrdered)}</strong></div>
                      <div><span>Delivered</span><strong>{numberLabel(selectedOrder.impressionsServed)}</strong></div>
                      <div><span>Order value</span><strong>{moneyLabel(selectedOrder.priceMinor, selectedOrder.currency)}</strong></div>
                    </div>
                    <div className="estimate-line"><span>Moderation</span><strong>{selectedOrder.videoStatus.replaceAll('_', ' ')}</strong></div>
                    <div className="estimate-line"><span>Payment</span><strong>{selectedOrder.paymentStatus.replaceAll('_', ' ')}</strong></div>
                    <div className="estimate-line"><span>Delivery</span><strong>{selectedOrder.orderStatus.replaceAll('_', ' ')}</strong></div>
                    <p className="payment-disclaimer">An order is eligible for delivery only after moderation approval and server-verified payment. Order value is not the same as money spent.</p>
                  </>
                )}
              </article>
              <article className="cabinet-card">
                <div className="card-heading"><div><h2>Activity history</h2><p>Recorded campaign events</p></div></div>
                {detailLoading ? <div className="cabinet-empty">Loading activity…</div> : campaignEvents.length ? (
                  <ol className="campaign-timeline">
                    {campaignEvents.map((event, index) => (
                      <li key={`${event.type}-${event.createdAt}-${index}`}>
                        <span className="timeline-dot" />
                        <div><strong>{event.type.replaceAll('.', ' ').replaceAll('_', ' ')}</strong><small>{event.toStatus ? `Status: ${event.toStatus.replaceAll('_', ' ')}` : 'Campaign created'} · {new Date(event.createdAt).toLocaleString()}</small>
                          {event.reason && <p className="timeline-reason">Reason: {event.reason}</p>}</div>
                      </li>
                    ))}
                  </ol>
                ) : <div className="cabinet-empty">No activity events recorded yet.</div>}
              </article>
            </section>
          )}

          {activeView === 'create' && (
            <section className="create-layout">
              <article className="cabinet-card create-card">
                <div className="card-heading"><div><h2>Campaign details</h2><p>Choose a video and an impression package.</p></div></div>
                <form className="cabinet-form" onSubmit={createOrder}>
                  <label className="cabinet-field"><span>Campaign name</span><input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} placeholder="e.g. Summer launch" required /></label>
                  <label className="cabinet-field"><span>YouTube video URL</span><input type="url" value={videoUrl} onChange={(event) => setVideoUrl(event.target.value)} placeholder="https://youtube.com/shorts/…" required /><small>Use a public YouTube video or Shorts link.</small></label>
                  <fieldset className="package-field"><legend>Impression package</legend><div className="package-options">
                    {[1000, 2500, 5000, 10000].map((value) => <button key={value} type="button" className={impressions === value ? 'package-option chosen' : 'package-option'} onClick={() => setImpressions(value)}><strong>{numberLabel(value)}</strong><small>impressions</small></button>)}
                  </div></fieldset>
                  <div className="form-submit-row"><span>Placement <b>Subway Runner · Shorts</b></span><button className="cabinet-button primary" type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Submit campaign →'}</button></div>
                </form>
              </article>
              <aside className="cabinet-card estimate-card">
                <div className="card-heading"><div><h2>Order estimate</h2><p>Calculated using current rate</p></div></div>
                <div className="estimate-amount">{moneyLabel(Math.round(estimatedPrice * 100), 'USD')}</div>
                <div className="estimate-line"><span>Impressions</span><strong>{numberLabel(impressions)}</strong></div>
                <div className="estimate-line"><span>Rate</span><strong>$1.00 / 1,000</strong></div>
                <div className="estimate-line total"><span>Estimated total</span><strong>{moneyLabel(Math.round(estimatedPrice * 100), 'USD')}</strong></div>
                <div className="estimate-warning"><span>ⓘ</span><p>Submitting an order does not collect payment or activate the campaign. It first enters moderation and awaits Altynka payment verification.</p></div>
              </aside>
            </section>
          )}

          {activeView === 'payments' && (
            <section className="cabinet-card">
              <div className="card-heading"><div><h2>Campaign payments</h2><p>Order totals and current payment state</p></div><strong className="payment-total">{moneyLabel(totalSpend, orders[0]?.currency || 'USD')} total order value</strong></div>
              {!orders.length && !loading ? <div className="cabinet-empty"><h3>No payments yet</h3><p>Payment records will appear after you submit a campaign.</p></div> : (
                <div className="campaign-table-wrap"><table className="campaign-table"><thead><tr><th>Campaign</th><th>Order amount</th><th>Payment status</th><th>Created</th></tr></thead><tbody>
                  {orders.map((order) => <tr key={order.id}><td><div className="campaign-name">{order.title}</div><div className="campaign-sub">Order {order.id.slice(0, 8)}</div></td><td>{moneyLabel(order.priceMinor, order.currency)}</td><td><span className={`campaign-status ${order.paymentStatus === 'confirmed' ? 'is-active' : 'is-pending'}`}>{order.paymentStatus.replaceAll('_', ' ')}</span></td><td>{new Date(order.createdAt).toLocaleDateString()}</td></tr>)}
                </tbody></table></div>
              )}
              <p className="payment-disclaimer">Payments are not processed inside this cabinet yet. An order remains inactive until the Altynka transfer is verified on-chain.</p>
            </section>
          )}

          <footer className="cabinet-footer"><span>PaidVidz · AltynGroup</span><span>Advertising for the AltynZ ecosystem</span></footer>
        </main>
      </div>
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

const CONFIGURED_WALLET_ORIGIN = import.meta.env.VITE_ZEROCHAIN_WALLET_ORIGIN?.trim() || '';

function requestWalletChallengeSignature(
  challenge: WalletAuthChallenge,
  walletOrigin: string,
  target: Window | null,
): Promise<Pick<WalletBridgeResponse, 'address' | 'network' | 'chain' | 'signature' | 'pubkey' | 'publicKey'>> {
  if (!target) return Promise.reject(new Error('AltynZ Wallet popup is not available.'));
  const id = globalThis.crypto?.randomUUID?.()
    ?? `paidvidz-sign-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.removeEventListener('message', handleMessage);
      window.clearTimeout(timeout);
    };
    const handleMessage = (event: MessageEvent<WalletBridgeResponse>) => {
      if (event.source !== target || event.origin !== walletOrigin) return;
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
      }, walletOrigin);
    } catch {
      cleanup();
      reject(new Error('Could not send the signature request to AltynZ wallet.'));
    }
  });
}

function LandingPage({
  onConnect,
  connecting,
  authStep,
  error,
}: {
  onConnect: () => void;
  connecting: boolean;
  authStep: 'idle' | 'access' | 'signature';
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
            <span className="eyebrow"><span className="eyebrow-dot" /> ADVERTISING FOR THE ALTYNZ ECOSYSTEM</span>
            <h1>Your video.<br /><span>Your audience.</span></h1>
            <p className="hero-description">
              Launch video campaigns and reach the AltynZ community through Subway Runner.
              Create an order, pay with Altynka and follow every impression from one simple cabinet.
            </p>
            <button className="connect-button" type="button" onClick={onConnect} disabled={connecting}>
              <span>{connecting
                ? authStep === 'signature' ? 'Waiting for signature…' : 'Waiting for wallet approval…'
                : 'Connect AltynZ Wallet'}</span>
              <span aria-hidden="true">↗</span>
            </button>
            {error && <p className="connect-error" role="alert">{error}</p>}
            <p className="connect-hint">{connecting
              ? authStep === 'signature'
                ? 'Step 2 of 2 · Sign the one-time login message in AltynZ Wallet.'
                : 'Step 1 of 2 · Approve access to your public wallet address in AltynZ Wallet.'
              : 'Step 1: approve wallet access. Step 2: sign a one-time login message. No separate account required.'}</p>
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
            <article className="step-card"><span className="step-number">02</span><h3>Pay with Altynka</h3><p>Fund your order with Altynka tokens through your AltynZ Wallet.</p></article>
            <article className="step-card"><span className="step-number">03</span><h3>Reach players</h3><p>Your approved video becomes available in Subway Runner. Track delivery in your cabinet.</p></article>
          </div>
        </section>
      </main>
      <footer className="landing-footer"><span>PAIDVIDZ · ALTYNGROUP</span><span>Built for the AltynZ ecosystem</span></footer>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState<WalletSession | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [authStep, setAuthStep] = useState<'idle' | 'access' | 'signature'>('idle');
  const [error, setError] = useState('');
  const [requestId, setRequestId] = useState('');
  const [popupHandshakeStarted, setPopupHandshakeStarted] = useState(false);
  const [walletPopupReady, setWalletPopupReady] = useState(false);
  const walletPopupRef = useRef<Window | null>(null);
  // Prevent an older session refresh (started before wallet login completed) from
  // overwriting the newly authenticated session with a stale null response.
  const sessionRevisionRef = useRef(0);
  const handshakeIdRef = useRef('');
  const walletOrigin = CONFIGURED_WALLET_ORIGIN || (
    window.location.hostname === 'paidvidz.altynz.cc'
      ? 'https://wallet.altynz.cc'
      : window.location.hostname.endsWith('.vercel.app')
        ? 'https://gpt-bridge-approval-fix.zwallet.pages.dev'
        : 'https://zwallet.pages.dev'
  );

  async function authenticateWalletSession(walletSession: WalletSession, origin: string) {
    setConnecting(true);
    setAuthStep('signature');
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

      const proof = await requestWalletChallengeSignature(
        challengeData.challenge,
        origin,
        walletPopupRef.current,
      );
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
      sessionRevisionRef.current += 1;
      setSession(verifyData.session);
      walletPopupRef.current = null;
      setWalletPopupReady(false);
      setRequestId('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Wallet authentication failed.');
    } finally {
      setConnecting(false);
      setAuthStep('idle');
    }
  }

  useEffect(() => {
    let active = true;
    let checking = false;

    const refreshSession = async () => {
      if (checking || document.visibilityState === 'hidden') return;
      checking = true;
      const requestRevision = sessionRevisionRef.current;
      try {
        const response = await fetch('/api/auth/session', {
          credentials: 'include',
          cache: 'no-store',
        });
        if (!response.ok) return;
        const data = await response.json() as { session?: WalletSession | null };
        if (!active || requestRevision !== sessionRevisionRef.current) return;
        const savedSession = data.session;
        if (savedSession?.address && savedSession.chain && savedSession.network) {
          setSession(savedSession);
        } else {
          setSession(null);
        }
      } catch {
        // A temporary network failure must not be mistaken for an expired session.
      } finally {
        checking = false;
      }
    };

    void refreshSession();
    const interval = window.setInterval(() => { void refreshSession(); }, 60_000);
    const onFocus = () => { void refreshSession(); };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refreshSession();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  // The wallet is opened as a first-party popup, not a third-party iframe.
  // This keeps its origin-scoped SharedWorker and unlocked session available.
  useEffect(() => {
    if (!popupHandshakeStarted) return;
    const target = walletPopupRef.current;
    const handshakeId = handshakeIdRef.current;
    if (!target || !handshakeId) return;

    let ready = false;
    let retry = 0;
    let timeout = 0;
    const sendHello = () => {
      if (target.closed) {
        window.clearInterval(retry);
        window.clearTimeout(timeout);
        setPopupHandshakeStarted(false);
        setConnecting(false);
        setError('AltynZ Wallet was closed before it could connect. Try again.');
        return;
      }
      try {
        target.postMessage({
          type: 'ALTYNZ_WALLET_HELLO',
          version: 1,
          requestId: handshakeId,
        }, walletOrigin);
      } catch {
        // The popup may still be navigating; retry until it is ready.
      }
    };
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.source !== target || event.origin !== walletOrigin || !event.data || typeof event.data !== 'object') return;
      const data = event.data as { type?: string; version?: number; requestId?: string; ready?: boolean; error?: string };
      if (data.type !== 'ALTYNZ_WALLET_READY' || data.version !== 1 || data.requestId !== handshakeId) return;
      if (ready) return;
      ready = true;
      window.clearInterval(retry);
      window.clearTimeout(timeout);
      setPopupHandshakeStarted(false);
      console.info('[PaidVidz Bridge] Wallet popup READY received:', { ready: data.ready, error: data.error || null });
      if (!data.ready) {
        setConnecting(false);
        setError(data.error || 'AltynZ Wallet rejected the connection origin.');
        return;
      }
      setWalletPopupReady(true);
      setRequestId(globalThis.crypto?.randomUUID?.()
        ?? `paidvidz-session-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    };

    retry = window.setInterval(sendHello, 400);
    timeout = window.setTimeout(() => {
      if (ready) return;
      window.clearInterval(retry);
      setPopupHandshakeStarted(false);
      setConnecting(false);
      setError('AltynZ Wallet did not respond. Keep the Wallet popup open, complete any access check, and try again.');
    }, 120_000);
    window.addEventListener('message', onMessage);
    sendHello();

    return () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(retry);
      window.clearTimeout(timeout);
    };
  }, [popupHandshakeStarted, walletOrigin]);

  useEffect(() => {
    if (!requestId || !walletPopupReady) return;
    const target = walletPopupRef.current;
    if (!target || target.closed) {
      setConnecting(false);
      setWalletPopupReady(false);
      setRequestId('');
      setError('AltynZ Wallet popup is no longer available. Reopen the connection and try again.');
      return;
    }

    const handleMessage = (event: MessageEvent<WalletBridgeResponse>) => {
      if (event.source !== target || event.origin !== walletOrigin) return;
      const data = event.data;
      if (!data || data.type !== 'ALTYNZ_WALLET_RESPONSE' || data.version !== 1 || data.requestId !== requestId) return;

      setRequestId('');
      console.info('[PaidVidz Bridge] Wallet getSession response received:', {
        ok: data.ok,
        hasSession: Boolean(data.session?.address && data.session.chain),
        requestId: data.requestId,
        error: data.error || null,
      });
      if (!data.ok || !data.session?.address || !data.session.chain || !data.session.network) {
        setConnecting(false);
        setWalletPopupReady(false);
        setError(data.error || 'AltynZ Wallet did not authorize this session.');
        return;
      }
      void authenticateWalletSession(data.session, event.origin);
    };

    window.addEventListener('message', handleMessage);
    const timeout = window.setTimeout(() => {
      console.error('[PaidVidz Bridge] Timed out waiting for Wallet getSession response:', requestId);
      setConnecting(false);
      setWalletPopupReady(false);
      setRequestId('');
      setError('AltynZ Wallet did not complete the request. Review the connection in the Wallet popup and try again.');
    }, 120_000);
    const closeCheck = window.setInterval(() => {
      if (!target.closed) return;
      window.clearInterval(closeCheck);
      window.clearTimeout(timeout);
      window.removeEventListener('message', handleMessage);
      setConnecting(false);
      setWalletPopupReady(false);
      setRequestId('');
      setError('AltynZ Wallet popup was closed before the request finished.');
    }, 500);

    console.info('[PaidVidz Bridge] Sending getSession request to Wallet popup:', requestId);
    target.postMessage({
      type: 'ALTYNZ_WALLET_REQUEST',
      version: 1,
      requestId,
      method: 'getSession',
    }, walletOrigin);

    return () => {
      window.removeEventListener('message', handleMessage);
      window.clearTimeout(timeout);
      window.clearInterval(closeCheck);
    };
  }, [requestId, walletPopupReady, walletOrigin]);

  function connectWallet() {
    setError('');
    setAuthStep('access');
    setConnecting(true);
    setWalletPopupReady(false);
    setRequestId('');

    // window.open must run synchronously in the click handler to avoid popup blockers.
    const popup = window.open(
      `${walletOrigin}/bridge/connect`,
      'altynz-wallet-bridge',
      'popup=yes,width=480,height=760,resizable=yes,scrollbars=yes',
    );
    if (!popup) {
      setConnecting(false);
      setAuthStep('idle');
      setError('Your browser blocked the AltynZ Wallet popup. Allow pop-ups for PaidVidz and try again.');
      return;
    }

    walletPopupRef.current = popup;
    handshakeIdRef.current = globalThis.crypto?.randomUUID?.()
      ?? `paidvidz-hello-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setPopupHandshakeStarted(true);
  }

  async function logoutWalletSession() {
    const response = await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
    });
    const data = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(data.error || 'Could not sign out.');
    sessionRevisionRef.current += 1;
    setSession(null);
    setError('');
  }

  if (session) return <CabinetApp advertiserAddress={session.address} onLogout={logoutWalletSession} />;
  return <LandingPage onConnect={connectWallet} connecting={connecting} authStep={authStep} error={error} />;
}
