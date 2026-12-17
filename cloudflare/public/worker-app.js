const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const MAINNET_CHAIN_ID = '0x1237';
const MAINNET_PARAMS = {
  chainId: MAINNET_CHAIN_ID,
  chainName: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: ['https://rpc.mainnet.chain.robinhood.com/'],
  blockExplorerUrls: ['https://robinhoodchain.blockscout.com/'],
};
const $ = (selector) => document.querySelector(selector);
let latestScan = null;
let latestInvoice = null;
let selectedProvider = null;
let walletAccount = null;
let pendingHolderChallenge = null;
let holderProofToken = null;
let holderBenefits = null;
const injectedProviders = new Map();
let walletConnectionResolver = null;
let metamaskClient = null;
let walletConnectProvider = null;
let walletConnectFlowPromise = null;
let walletChoiceInProgress = false;
const walletChoiceMap = new Map();
let connectedProviderListeners = null;
const USDG_CONTRACT = '0x5fc5360d0400a0fd4f2af552add042d716f1d168';
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[c]);
const show = (message, ok = false) => { const target = $('#scanMessage'); if (target) { target.textContent = message; target.className = `form-message ${ok ? 'success' : 'error'}`; } };
const paymentMessage = (message, ok = false) => { const target = $('#paymentMessage'); if (target) { target.textContent = message; target.className = `form-message ${ok ? 'success' : 'error'}`; } };
const request = async (path, options = {}) => { const response = await fetch(path, { ...options, headers: { ...(options.headers ?? {}), ...(options.body ? { 'content-type': 'application/json' } : {}) }, cache: 'no-store' }); const data = await response.json(); if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`); return data; };
const provider = () => selectedProvider || window.ethereum || injectedProviders.values().next().value?.provider || null;
const shortAddress = (address) => address ? `${address.slice(0, 6)}…${address.slice(-4)}` : 'WALLET READY';
const setWalletStatus = (text, connected = false) => { const target = $('#walletStatus'); if (target) { target.textContent = text; target.classList.toggle('wallet-connected', connected); } const button = $('#connectWallet'); if (button) button.textContent = connected ? shortAddress(walletAccount) : 'Connect wallet'; };
const tokenUtilityMessage = (message, ok = false) => { const target = $('#tokenUtilityMessage'); if (target) { target.textContent = message; target.className = `form-message ${ok ? 'success' : 'error'}`; } };
const clearHolderProof = () => { pendingHolderChallenge = null; holderProofToken = null; holderBenefits = null; const message = $('#holderChallengeText'); if (message) { message.hidden = true; message.textContent = ''; } const sign = $('#signHolderChallenge'); if (sign) sign.hidden = true; const discount = $('#holderBenefit')?.querySelector('option[value="holder_discount"]'); if (discount) discount.disabled = true; const benefit = $('#holderBenefit'); if (benefit) benefit.value = 'none'; updateHolderPrice(); };
const updateHolderPrice = () => { const discount = $('#holderBenefit')?.value === 'holder_discount'; const button = $('#createInvoice'); if (button) button.textContent = `Connect wallet and pay $${discount ? '23.20' : '29.00'}`; const notice = $('#holderBenefitNotice'); if (notice && discount) notice.textContent = 'A signed wallet proof and fresh mainnet balance checks are required again when the invoice is created. The 20% discount applies only to this paid expanded report and never stacks with another benefit.'; else if (notice) notice.textContent = 'The short bounded summary is free and available to everyone. After signature and balance checks, wallets holding at least 3,333,333 369 may qualify for a 20% discount on the paid expanded report. Holding 369 does not make the full report free.'; };
const hexValue = (value) => `0x${BigInt(value).toString(16)}`;
const tokenTransferData = (recipient, amount) => `0xa9059cbb${recipient.replace(/^0x/, '').padStart(64, '0')}${BigInt(amount).toString(16).padStart(64, '0')}`;
const formatUnitsExact = (rawAmount, decimals) => {
  if (typeof rawAmount !== 'string' || !/^\d{1,78}$/.test(rawAmount) || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error('Invoice display amount is invalid. Payment was blocked.');
  const amount = BigInt(rawAmount);
  const scale = 10n ** BigInt(decimals);
  const whole = amount / scale;
  const fraction = (amount % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
};
const closeWalletModal = () => { const modal = $('#walletModal'); if (modal) modal.hidden = true; };
const closeWalletConnectQr = async (message = 'WalletConnect connection cancelled.') => {
  const modal = $('#walletConnectQrModal'); if (modal) modal.hidden = true;
  const wallet = walletConnectProvider;
  if (typeof wallet?.disconnect === 'function') { try { await wallet.disconnect(); } catch { /* already closed */ } }
  await resetWalletConnectProvider();
  walletConnectionResolver?.reject(new Error(message)); walletConnectionResolver = null;
};
const openWalletConnectQr = async (uri) => {
  const modal = $('#walletConnectQrModal'); const image = $('#walletConnectQrImage');
  if (!modal || !image || typeof window.RobinhoodWalletConnect?.toDataURL !== 'function') throw new Error('WalletConnect QR renderer is unavailable.');
  image.src = await window.RobinhoodWalletConnect.toDataURL(uri);
  modal.hidden = false;
};
const renderWalletOptions = () => {
  const target = $('#walletOptions'); if (!target) return;
  walletChoiceMap.clear();
  const choices = [
    { key: 'metamask-connect', label: 'MetaMask', detail: 'Extension, QR code or mobile deeplink', available: true, kind: 'metamask' },
    { key: 'robinhood-walletconnect', label: 'Robinhood Wallet', detail: 'WalletConnect QR code or mobile link', available: true, kind: 'walletconnect' },
  ];
  for (const [key, record] of injectedProviders) {
    const name = record.info?.name || 'Browser wallet';
    if (name.toLowerCase().includes('metamask')) continue;
    choices.push({ key, label: name, detail: 'Installed browser wallet provider', available: true, kind: 'injected', record });
  }
  choices.forEach((choice) => walletChoiceMap.set(choice.key, choice));
  target.innerHTML = choices.map((choice) => `<button class="wallet-option" type="button" data-wallet-key="${escapeHtml(choice.key)}"><span class="wallet-option-mark">${escapeHtml(choice.label.slice(0, 1).toUpperCase())}</span><span><strong>${escapeHtml(choice.label)}</strong><small>${escapeHtml(choice.detail)}</small></span><b aria-hidden="true">→</b></button>`).join('');
  target.querySelectorAll('[data-wallet-key]').forEach((button) => button.addEventListener('click', () => chooseWallet(button.dataset.walletKey)));
};
const isMainnetChainId = (chainId) => { try { return BigInt(chainId) === 4663n; } catch { return false; } };
const removeProviderListeners = () => {
  if (!connectedProviderListeners) return;
  const { wallet, handlers } = connectedProviderListeners;
  for (const [eventName, handler] of Object.entries(handlers)) {
    if (typeof wallet.removeListener === 'function') wallet.removeListener(eventName, handler);
    else if (typeof wallet.off === 'function') wallet.off(eventName, handler);
  }
  connectedProviderListeners = null;
};
const bindProviderEvents = (wallet) => {
  removeProviderListeners();
  if (typeof wallet?.on !== 'function') return;
  const handlers = {
    accountsChanged: (accounts) => {
      const nextAccount = Array.isArray(accounts) && ADDRESS_RE.test(accounts[0] || '') ? accounts[0] : null;
      if (!nextAccount || !walletAccount || nextAccount.toLowerCase() !== walletAccount.toLowerCase()) clearHolderProof();
      walletAccount = nextAccount;
      if (!nextAccount) { selectedProvider = null; removeProviderListeners(); }
      setWalletStatus(walletAccount ? shortAddress(walletAccount) : 'WALLET READY', Boolean(walletAccount));
      paymentMessage(nextAccount ? 'Wallet account changed. Review the account and reconnect before paying.' : 'Wallet disconnected. Reconnect before continuing.');
    },
    chainChanged: (chainId) => {
      paymentMessage(isMainnetChainId(chainId) ? 'Robinhood Chain mainnet is active.' : 'Wrong wallet network. Payment is blocked until Robinhood Chain mainnet is active.');
    },
    disconnect: () => {
      clearHolderProof();
      walletAccount = null;
      selectedProvider = null;
      setWalletStatus('WALLET READY', false);
      removeProviderListeners();
      paymentMessage('Wallet disconnected. Reconnect before continuing.');
    },
  };
  for (const [eventName, handler] of Object.entries(handlers)) wallet.on(eventName, handler);
  connectedProviderListeners = { wallet, handlers };
};
const ensureWalletContext = async (wallet, expectedAccount = walletAccount, switchNetwork = true) => {
  if (!wallet?.request || wallet !== selectedProvider) throw new Error('The selected wallet connection is no longer active. Reconnect and try again.');
  const readAccount = async () => {
    const accounts = await wallet.request({ method: 'eth_accounts' });
    const account = Array.isArray(accounts) ? accounts[0] : null;
    if (typeof account !== 'string' || !ADDRESS_RE.test(account)) throw new Error('The wallet has no active EVM account. Reconnect and try again.');
    if (expectedAccount && account.toLowerCase() !== expectedAccount.toLowerCase()) {
      clearHolderProof();
      walletAccount = account;
      setWalletStatus(shortAddress(account), true);
      throw new Error('Wallet account changed. Review the active account and repeat the action.');
    }
    if (!walletAccount || account.toLowerCase() !== walletAccount.toLowerCase()) {
      clearHolderProof();
      walletAccount = account;
      setWalletStatus(shortAddress(account), true);
      throw new Error('Wallet account changed. Review the active account and repeat the action.');
    }
    return account;
  };
  const account = await readAccount();
  let chainId = await wallet.request({ method: 'eth_chainId' });
  if (!isMainnetChainId(chainId) && switchNetwork) {
    try { await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: MAINNET_CHAIN_ID }] }); }
    catch (error) {
      if (error?.code !== 4902) throw error;
      await wallet.request({ method: 'wallet_addEthereumChain', params: [MAINNET_PARAMS] });
    }
    chainId = await wallet.request({ method: 'eth_chainId' });
  }
  if (!isMainnetChainId(chainId)) throw new Error('Wrong wallet network. Switch to Robinhood Chain mainnet before paying.');
  const confirmedAccount = await readAccount();
  if (confirmedAccount.toLowerCase() !== account.toLowerCase()) throw new Error('Wallet account changed during network verification. Repeat the action.');
  return confirmedAccount;
};
const openWalletModal = () => { window.dispatchEvent(new Event('eip6963:requestProvider')); renderWalletOptions(); const modal = $('#walletModal'); if (modal) { modal.hidden = false; $('#walletModalMessage').textContent = ''; $('#walletModalMessage').className = 'form-message'; $('#walletModalClose')?.focus(); } };
const finishWalletConnection = async (wallet, accounts) => {
  if (!wallet?.request) throw new Error('The selected wallet did not provide an EIP-1193 interface.');
  if (!Array.isArray(accounts) || !accounts[0]) throw new Error('Wallet connection was not approved.');
  if (!ADDRESS_RE.test(accounts[0])) throw new Error('The wallet returned an invalid EVM account.');
  if (walletAccount && walletAccount.toLowerCase() !== accounts[0].toLowerCase()) clearHolderProof();
  selectedProvider = wallet;
  walletAccount = accounts[0];
  bindProviderEvents(wallet);
  await ensureWalletContext(wallet, walletAccount, true);
  setWalletStatus(shortAddress(walletAccount), true);
  paymentMessage(`Wallet connected: ${shortAddress(walletAccount)} · Robinhood Chain mainnet`, true);
  show(`Wallet connected: ${shortAddress(walletAccount)} · Robinhood Chain mainnet.`, true);
  closeWalletModal();
  return wallet;
};
const getWalletConnectProvider = async () => {
  if (walletConnectProvider) return walletConnectProvider;
  if (!window.RobinhoodWalletConnect?.createProvider) throw new Error('WalletConnect bundle is unavailable. Reload the page and try again.');
  const config = await request('/api/wallet-connect-config');
  if (typeof config.projectId !== 'string' || !/^[a-f0-9]{32}$/i.test(config.projectId)) throw new Error('WalletConnect is not configured for this app yet.');
  walletConnectProvider = await window.RobinhoodWalletConnect.createProvider({
    projectId: config.projectId,
    metadata: {
      name: '369 Aether / Robinhood Chain Builder',
      description: 'Robinhood Chain contract evidence and optional ETH/USDG report payment',
      url: location.origin,
      icons: [`${location.origin}/assets/369-favicon.svg`],
    },
    showQrModal: false,
    chains: [4663],
    rpcMap: { 4663: MAINNET_PARAMS.rpcUrls[0] },
    methods: ['eth_sendTransaction', 'personal_sign'],
    events: ['chainChanged', 'accountsChanged'],
    optionalMethods: ['eth_accounts', 'eth_requestAccounts', 'eth_chainId', 'wallet_switchEthereumChain', 'wallet_addEthereumChain'],
  });
  return walletConnectProvider;
};
const resetWalletConnectProvider = async () => {
  const staleProvider = walletConnectProvider;
  walletConnectProvider = null;
  if (typeof staleProvider?.disconnect === 'function') {
    try { await staleProvider.disconnect(); } catch { /* stale proposal/session is already unusable */ }
  }
};
const chooseWallet = async (key) => {
  if (walletChoiceInProgress) return;
  const choice = walletChoiceMap.get(key); if (!choice) return;
  walletChoiceInProgress = true;
  const modalMessage = $('#walletModalMessage');
  try {
    if (modalMessage) { modalMessage.textContent = `Opening ${choice.label}…`; modalMessage.className = 'form-message success'; }
    closeWalletModal();
    let wallet; let accounts;
    if (choice.kind === 'metamask') {
      if (!window.RobinhoodMetaMaskConnect?.createEVMClient) throw new Error('MetaMask Connect bundle is unavailable. Reload the page and try again.');
      metamaskClient ??= await window.RobinhoodMetaMaskConnect.createEVMClient({ dapp: { name: 'Robinhood Chain Builder', url: location.origin }, api: { supportedNetworks: { [MAINNET_CHAIN_ID]: MAINNET_PARAMS.rpcUrls[0] } }, ui: { preferExtension: true, showInstallModal: true }, analytics: { enabled: false } });
      const result = await metamaskClient.connect({ chainIds: [MAINNET_CHAIN_ID] });
      wallet = metamaskClient.getProvider(); accounts = result.accounts;
    } else if (choice.kind === 'walletconnect') {
      wallet = await getWalletConnectProvider();
      wallet.on('display_uri', (uri) => { openWalletConnectQr(uri).catch((error) => { $('#tokenUtilityMessage')?.replaceChildren(document.createTextNode(error.message)); }); });
      if (!wallet.session) await wallet.connect();
      accounts = await wallet.request({ method: 'eth_requestAccounts' });
    } else { wallet = choice.record.provider; accounts = await wallet.request({ method: 'eth_requestAccounts' }); }
    const connected = await finishWalletConnection(wallet, accounts);
    walletConnectionResolver?.resolve(connected); walletConnectionResolver = null;
  } catch (error) {
    if (choice.kind === 'walletconnect') { $('#walletConnectQrModal').hidden = true; await resetWalletConnectProvider(); }
    openWalletModal();
    if (modalMessage) { modalMessage.textContent = error instanceof Error ? error.message : 'Wallet connection failed.'; modalMessage.className = 'form-message error'; }
    walletConnectionResolver?.reject(error); walletConnectionResolver = null;
  } finally { walletChoiceInProgress = false; }
};
const connectWallet = async () => {
  if (walletAccount && selectedProvider) {
    await ensureWalletContext(selectedProvider, walletAccount, true);
    return selectedProvider;
  }
  if (walletConnectFlowPromise) return walletConnectFlowPromise;
  walletConnectFlowPromise = new Promise((resolve, reject) => { walletConnectionResolver = { resolve, reject }; openWalletModal(); });
  try { return await walletConnectFlowPromise; } finally { walletConnectFlowPromise = null; }
};
const renderAiReview = (review) => {
  if (!review) return '';
  const observations = Array.isArray(review.observations) ? review.observations : [];
  const refs = (items) => items.map((ref) => `<a class="evidence-ref" href="#${escapeHtml(ref)}"><code>${escapeHtml(ref)}</code></a>`).join(' ');
  return `<section class="ai-review" aria-labelledby="aiReviewTitle"><div class="sheet-header"><span class="label" id="aiReviewTitle">AI CONTEXT</span><span class="live-tag">${escapeHtml(review.status)}${review.model ? ` · ${escapeHtml(review.model)}` : ''}</span></div><p class="ai-summary">${escapeHtml(review.summary)}</p>${observations.length ? `<div class="ai-observations">${observations.map((item) => `<article class="ai-observation"><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.explanation)}</p><p class="ai-citations">Evidence: ${refs(item.evidenceRefs)}</p><p class="ai-next-step"><strong>Careful next step:</strong> ${escapeHtml(item.nextStep)} <span>Confidence: ${escapeHtml(item.confidence)}</span></p></article>`).join('')}</div>` : ''}${Array.isArray(review.unknowns) && review.unknowns.length ? `<ul class="ai-unknowns">${review.unknowns.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}<p class="ai-boundary">AI may explain these observations; it does not inspect unobserved bytecode.</p></section>`;
};
const renderHumanSummary = (report) => {
  const bytecode = report.evidence.find((item) => item.id === 'contract.bytecode');
  const proxyItems = report.evidence.filter((item) => ['storage.implementation', 'storage.admin', 'storage.beacon'].includes(item.id));
  const proxyDetected = proxyItems.some((item) => item.status === 'confirmed');
  const proxyUnknown = proxyItems.some((item) => item.status === 'unknown');
  const contractFound = bytecode?.status === 'confirmed';
  const checked = `You checked ${escapeHtml(report.contract)} on ${escapeHtml(report.network)} at pinned block ${escapeHtml(report.snapshotBlock)}. The scan checked whether executable bytecode exists and inspected the standard EIP-1967 implementation, admin and beacon storage slots.`;
  const found = contractFound ? 'Executable contract bytecode was found at this address.' : 'No executable contract bytecode was confirmed at this address.';
  const meaning = proxyDetected ? 'At least one standard EIP-1967 proxy surface was observed. The implementation or administrative control needs further review before interacting.' : proxyUnknown ? 'The standard proxy-slot check was inconclusive for at least one slot. Do not treat that uncertainty as safety.' : 'The standard EIP-1967 proxy surfaces were not detected. This reduces concern about that specific standard pattern, but does not rule out custom upgrade logic or other risks.';
  return `<section class="human-summary" aria-labelledby="humanSummaryTitle"><div class="human-summary-head"><div><p class="eyebrow">PLAIN-LANGUAGE RESULT</p><h2 id="humanSummaryTitle">What this scan means</h2></div><span class="decision-badge">DO NOT APPROVE A TRANSFER FROM THIS SCAN ALONE</span></div><div class="human-summary-grid"><article><span class="human-summary-label">What you checked</span><p>${checked}</p></article><article><span class="human-summary-label">What was found</span><p>${escapeHtml(found)}</p><p>${escapeHtml(meaning)}</p></article><article><span class="human-summary-label">Can you trust it and send money?</span><p><strong>No — this result is not an approval to send funds.</strong> It does not prove that the code is honest, that funds can be withdrawn, that a token will retain value, or that a specific transaction is safe.</p></article><article><span class="human-summary-label">What to do next</span><p>Verify the project and recipient, understand the exact wallet transaction and approvals, review the complete report, and seek a manual code review for material funds. Treat <strong>not detected</strong> as “not found by this check”, not as “safe”; treat <strong>unknown</strong> as insufficient data.</p></article></div><p class="confidence-note"><strong>Important:</strong> confidence describes the reliability of one technical observation. It is not the probability that the contract is safe.</p></section>`;
};
const render = (result) => {
  latestScan = result;
  $('#paymentHeading').textContent = 'Unlock the complete report.';
  latestInvoice = null;
  $('#openPaidCheckout').hidden = false;
  $('#createInvoice').hidden = false;
  $('#invoiceDetails').hidden = true;
  $('#retrieveReport').hidden = true;
  paymentMessage('');
  const report = result.report;
  $('#resultHeading').innerHTML = 'Evidence at <code id="resultBlock"></code>.';
  $('#resultBlock').textContent = report.snapshotBlock;
  const evidence = report.evidence.map((item) => {
    const source = /^https:\/\//.test(item.sourceUrl || '') ? `<a class="source-link" href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noreferrer">Open explorer source</a>` : '';
    const stateClass = item.status === 'confirmed' ? 'confirmed' : item.status === 'unknown' ? 'unknown' : 'limited';
    return `<article class="evidence-item" id="${escapeHtml(item.id)}"><div><b class="state ${stateClass}">${escapeHtml(item.status)}</b><b class="confidence">${escapeHtml(item.confidence)}</b></div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.explanation)}</p><small>${escapeHtml(item.method)}${item.blockNumber ? ` · block ${escapeHtml(item.blockNumber)}` : ''}</small>${source}</article>`;
  }).join('');
  $('#resultSummary').innerHTML = `<div class="result-meta"><span>Network<strong>${escapeHtml(report.network)}</strong></span><span>Contract<strong><code>${escapeHtml(report.contract)}</code></strong></span><span>Snapshot block<strong>${escapeHtml(report.snapshotBlock)}</strong></span><span>Access<strong>Free summary</strong></span></div>${renderHumanSummary(report)}<div class="evidence-heading"><p class="eyebrow">TECHNICAL OBSERVATIONS</p><p>These are individual facts, not a safety rating. <strong>Confirmed</strong> means this method observed the item; <strong>not detected</strong> means this check did not find it; <strong>unknown</strong> means the data was insufficient.</p></div><div class="evidence-grid">${evidence}</div><div class="paid-callout"><strong>Full report available for $${(report.paidReport.priceUsdCents / 100).toFixed(2)}</strong><span>The free scan shows selected snapshot and proxy evidence. The complete JSON/Markdown evidence report is delivered after wallet payment verification.</span></div>${renderAiReview(report.aiReview)}<p class="result-disclaimer">${escapeHtml(report.disclaimer)}</p><ul class="coverage-list">${report.coverageLimitations.map((text) => `<li>${escapeHtml(text)}</li>`).join('')}</ul>`;
  $('#reportDetails')?.setAttribute('hidden', '');
  $('#markdownReport').textContent = '';
  $('#jsonReport').textContent = '';
  $('#scanResult').hidden = false;
  $('#paymentPanel').hidden = false;
  $('#scanResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
};
const buildPaymentTransaction = (invoice, account) => {
  if (!ADDRESS_RE.test(account || '')) throw new Error('Connect a valid wallet account before paying.');
  if (!invoice || invoice.network !== 'mainnet' || !isMainnetChainId(invoice.chainId)) throw new Error('Invoice is not for Robinhood Chain mainnet. Payment was blocked.');
  const expiresAt = Date.parse(invoice.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) throw new Error('Invoice is expired or has no valid expiry. Payment was blocked. Request a new invoice.');
  if (!ADDRESS_RE.test(invoice.recipient || '')) throw new Error('Invoice recipient is invalid. Payment was blocked.');
  if (invoice.asset === 'ETH') {
    if (typeof invoice.amountWei !== 'string' || !/^\d{1,78}$/.test(invoice.amountWei)) throw new Error('Invoice ETH amount is invalid. Payment was blocked.');
    const amount = BigInt(invoice.amountWei);
    if (amount <= 0n || amount >= 1n << 256n) throw new Error('Invoice ETH amount is outside the valid transaction range.');
    return { from: account, to: invoice.recipient, value: hexValue(invoice.amountWei) };
  }
  if (invoice.asset === 'USDG') {
    if (typeof invoice.tokenContract !== 'string' || invoice.tokenContract.toLowerCase() !== USDG_CONTRACT || Number(invoice.tokenDecimals) !== 6) throw new Error('Invoice USDG contract or decimals do not match the configured asset. Payment was blocked.');
    const amountUnits = invoice.amountUnits ?? invoice.amountWei;
    if (typeof amountUnits !== 'string' || !/^\d{1,78}$/.test(amountUnits)) throw new Error('Invoice USDG amount is invalid. Payment was blocked.');
    const amount = BigInt(amountUnits);
    if (amount <= 0n || amount >= 1n << 256n) throw new Error('Invoice USDG amount is outside the valid transaction range.');
    return { from: account, to: USDG_CONTRACT, value: '0x0', data: tokenTransferData(invoice.recipient, amountUnits) };
  }
  throw new Error('Unsupported payment asset. Payment was blocked.');
};
const PENDING_KEY = 'rcb.pendingPayment.v1';
let tabPayment = null;
const savePendingPayment = (record) => {
  tabPayment = record;
  try { localStorage.setItem(PENDING_KEY, JSON.stringify(record)); }
  catch { show('Recovery storage is unavailable. Keep this tab open and save the report when delivered.'); }
};
const loadPendingPayment = () => { try { const raw = localStorage.getItem(PENDING_KEY); if (!raw) return null; const record = JSON.parse(raw); return record && /^scan_[0-9a-f-]{36}$/i.test(record.scanId) && record.invoice?.scanId === record.scanId && typeof record.invoice.accessToken === 'string' && record.invoice.accessToken && typeof record.invoice.invoiceId === 'string' && /^\d{1,78}$/.test(record.invoice.amountUnits ?? record.invoice.amountWei) && [6,18].includes(record.invoice.tokenDecimals ?? 18) && /^0x[0-9a-fA-F]{64}$/.test(record.txHash || '') ? record : null; } catch { return null; } };
const retrievePaidReport = async () => {
  const scan = latestScan;
  const invoice = latestInvoice;
  if (!scan || !invoice || invoice.scanId !== scan.scanId) throw new Error('Invoice and scan do not match.');
  const report = await request(`/api/reports/${encodeURIComponent(scan.scanId)}`, { headers: { Authorization: `Bearer ${invoice.accessToken}` } });
  if (report.scan_id !== scan.scanId || typeof report.json_report !== 'string' || typeof report.markdown_report !== 'string') {
    throw new Error('Report integrity check failed.');
  }
  const bytes = new TextEncoder().encode(report.json_report + '\n' + report.markdown_report);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  if (digest !== report.report_hash) throw new Error('Report integrity check failed.');
  if (latestScan !== scan || latestInvoice !== invoice) return;
  if (!scan.report) {
    $('#resultHeading').textContent = 'Recovered paid report';
    $('#resultSummary').textContent = `Scan ${report.scan_id} · Block ${report.snapshot_block}`;
  } else {
    $('#resultBlock').textContent = report.snapshot_block;
  }
  $('#scanResult').hidden = false;
  $('#openPaidCheckout').hidden = true;
  $('#createInvoice').hidden = true;
  $('#walletPaymentStatus').textContent = 'Payment confirmed. No further payment is needed.';
  $('#markdownReport').textContent = report.markdown_report;
  $('#jsonReport').textContent = report.json_report;
  $('#reportDetails').hidden = false;
  paymentMessage('Paid report delivered and integrity-checked.', true);
  $('#reportDetails').scrollIntoView({ behavior: 'smooth', block: 'start' });
};
const verifyAndDeliver = async (txHash) => {
  const invoice = latestInvoice;
  const scan = latestScan;
  if (!invoice || invoice.scanId !== scan?.scanId) throw new Error('Invoice and scan do not match.');
  $('#createInvoice').hidden = true;
  $('#openPaidCheckout').hidden = true;
  $('#retrieveReport').hidden = true;
  $('#walletPaymentStatus').textContent = 'Transaction sent. Waiting for Robinhood Chain confirmation…';
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (invoice !== latestInvoice || scan !== latestScan) return;
    const result = await request('/api/payments/verify', { method: 'POST', headers: { Authorization: `Bearer ${latestInvoice.accessToken}` }, body: JSON.stringify({ invoiceId: latestInvoice.invoiceId, txHash }) });
    if (invoice !== latestInvoice || scan !== latestScan) return;
    if (result.status === 'confirmed') { await retrievePaidReport(); return; }
    if (result.status !== 'pending' && result.status !== 'awaiting_confirmations') throw new Error(result.reason || 'Payment verification failed.');
    $('#walletPaymentStatus').textContent = `${result.status === 'pending' ? 'Transaction found; waiting for receipt' : 'Waiting for confirmations'}… ${result.confirmations ? `${result.confirmations}/${result.requiredConfirmations}` : ''}`;
    await new Promise((resolve) => setTimeout(resolve, 8000));
  }
  throw new Error('Confirmation is taking longer than expected. Keep this page open and try Verify payment again.');
};
window.addEventListener('eip6963:announceProvider', (event) => { if (event.detail?.provider) { injectedProviders.set(event.detail.info?.uuid || String(injectedProviders.size), { provider: event.detail.provider, info: event.detail.info || {} }); if (!$('#walletModal')?.hidden) renderWalletOptions(); } });
window.dispatchEvent(new Event('eip6963:requestProvider'));
document.querySelectorAll('[data-wallet-close]').forEach((element) => element.addEventListener('click', () => { closeWalletModal(); if (walletConnectionResolver) { walletConnectionResolver.reject(new Error('Wallet selection cancelled.')); walletConnectionResolver = null; } }));
['#walletConnectQrClose', '#walletConnectQrCancel'].forEach((selector) => $(selector)?.addEventListener('click', () => { closeWalletConnectQr('WalletConnect connection cancelled.'); }));
if (location.protocol === 'file:') {
  $('#scanForm')?.addEventListener('submit', (event) => { event.preventDefault(); show('This is a visual file preview only. The Worker API is not running here.'); });
} else {
  $('#scanForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    if (!ADDRESS_RE.test(data.contractAddress || '')) return show('Use a valid 0x-prefixed 40-byte public contract address.');
    if (!form.elements.readOnlyAcknowledged.checked) return show('Accept the read-only evidence boundary before scanning.');
    const button = form.querySelector('button[type="submit"]'); button.disabled = true; show('Reading the selected Robinhood Chain RPC and pinning a snapshot…', true);
    try { const result = await request('/api/scan', { method: 'POST', body: JSON.stringify({ contractAddress: data.contractAddress, network: data.network, readOnlyAcknowledged: true }) }); render(result); show(`Scan complete. Snapshot block ${result.report.snapshotBlock}.`, true); }
    catch (error) { show(error instanceof Error ? error.message : 'Scan failed. Please try again.'); }
    finally { button.disabled = false; }
  });
}
$('#connectWallet')?.addEventListener('click', async () => { const button = $('#connectWallet'); if (button) button.disabled = true; show('Choose a wallet to connect…', true); try { await connectWallet(); } catch (error) { if (error?.message !== 'Wallet selection cancelled.') { setWalletStatus('WALLET NOT CONNECTED', false); const message = error instanceof Error ? error.message : 'Wallet connection failed.'; paymentMessage(message); show(message); } } finally { if (button) button.disabled = false; } });
$('#use369Token')?.addEventListener('click', () => { const address = $('#contractAddress'); const network = $('#network'); if (address) address.value = '0xde4a70d9c0d0623cf8784e671e2c8e756508d211'; if (network) network.value = 'mainnet'; tokenUtilityMessage('Official 369 Aether contract loaded into the scan form.', true); address?.focus(); });
const requestHolderChallenge = async () => {
  if (!walletAccount || !ADDRESS_RE.test(walletAccount)) throw new Error('Connect a wallet before checking 369 benefits.');
  pendingHolderChallenge = await request('/api/holder/challenge', { method: 'POST', body: JSON.stringify({ wallet: walletAccount }) });
  $('#holderChallengeText').textContent = pendingHolderChallenge.message;
  $('#holderChallengeText').hidden = false;
  $('#signHolderChallenge').hidden = false;
  return pendingHolderChallenge;
};
const completeHolderVerification = async () => {
  const button = $('#signHolderChallenge');
  if (!walletAccount || !selectedProvider) throw new Error('Connect a wallet before signing the holder verification message.');
  if (!pendingHolderChallenge || pendingHolderChallenge.wallet.toLowerCase() !== walletAccount.toLowerCase()) await requestHolderChallenge();
  if (button) button.disabled = true;
  try {
    const messageHex = `0x${Array.from(new TextEncoder().encode(pendingHolderChallenge.message), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
    const signature = await provider().request({ method: 'personal_sign', params: [messageHex, walletAccount] });
    const result = await request('/api/holder/verify', { method: 'POST', body: JSON.stringify({ challengeId: pendingHolderChallenge.challengeId, signature }) });
    holderProofToken = result.proofToken;
    holderBenefits = result.benefits;
    pendingHolderChallenge = null;
    const discount = $('#holderBenefit')?.querySelector('option[value="holder_discount"]');
    if (discount) discount.disabled = !result.benefits.discountEligible;
    if (!result.benefits.discountEligible && $('#holderBenefit')) $('#holderBenefit').value = 'none';
    $('#holderChallengeText').hidden = true;
    if (button) button.hidden = true;
    updateHolderPrice();
    const tier = result.benefits.discountEligible ? 'eligible for the 20% paid-report discount ($23.20), subject to the balance recheck when invoicing' : 'not yet eligible for the 20% discount; 3,333,333 369 is required';
    tokenUtilityMessage(`Wallet signature verified. Current mainnet balance: ${result.balance} 369. You are ${tier}. The short bounded summary is free for everyone. Verification is temporary; the threshold balance is checked again when a discounted invoice is created, including at a block approximately 6,000 blocks earlier.`, true);
  } catch (error) {
    tokenUtilityMessage(error instanceof Error ? error.message : 'Holder signature verification failed.');
  } finally { if (button) button.disabled = false; }
};
$('#check369Holder')?.addEventListener('click', async () => { const button = $('#check369Holder'); if (button) button.disabled = true; tokenUtilityMessage('Connecting wallet and requesting a fresh verification signature…', true); try { await connectWallet(); clearHolderProof(); await requestHolderChallenge(); tokenUtilityMessage(`A fresh message is ready for ${shortAddress(walletAccount)}. Confirm the non-transaction signature in your wallet to check 369 benefits.`, true); await completeHolderVerification(); } catch (error) { tokenUtilityMessage(error instanceof Error ? error.message : 'Could not complete holder verification.'); } finally { if (button) button.disabled = false; } });
$('#signHolderChallenge')?.addEventListener('click', async () => { tokenUtilityMessage('Requesting a fresh holder challenge and opening the wallet signature prompt…', true); await completeHolderVerification(); });
$('#holderBenefit')?.addEventListener('change', updateHolderPrice);
$('#openPaidCheckout')?.addEventListener('click', () => { $('#paymentPanel').hidden = false; $('#paymentPanel').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
$('#copyJson')?.addEventListener('click', async () => { if (latestInvoice) { await navigator.clipboard.writeText($('#jsonReport').textContent); paymentMessage('JSON report copied to clipboard.', true); } });
$('#downloadJson')?.addEventListener('click', () => { if (!latestScan) return; const url = URL.createObjectURL(new Blob([$('#jsonReport').textContent], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = latestScan.report ? `${latestScan.report.contract.toLowerCase()}-${latestScan.report.network}.json` : `${latestScan.scanId}.json`; link.click(); URL.revokeObjectURL(url); });
$('#createInvoice')?.addEventListener('click', async () => {
  if (!latestScan) return;
  const button = $('#createInvoice'); button.disabled = true;
  try {
    const scan = latestScan;
    const wallet = await connectWallet();
    const invoiceAccount = await ensureWalletContext(wallet, walletAccount, true);
    const key = crypto.randomUUID() + crypto.randomUUID();
    const asset = $('#paymentAsset')?.value || 'ETH';
    const benefit = $('#holderBenefit')?.value || 'none'; if (benefit === 'holder_discount' && !holderProofToken) throw new Error('Verify the holder wallet before applying the 20% discount.');
    if (scan !== latestScan) return;
    const invoice = await request('/api/invoices', { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ scanId: latestScan.scanId, asset, benefit, ...(benefit === 'holder_discount' ? { holderProof: holderProofToken } : {}) }) });
    if (scan !== latestScan) return;
    if (invoice.scanId !== scan.scanId || !invoice.accessToken) throw new Error('Invoice access unavailable. Payment was blocked.');
    latestInvoice = invoice;
    const transaction = buildPaymentTransaction(invoice, invoiceAccount);
    const decimals = Number(latestInvoice.tokenDecimals ?? 18);
    const units = latestInvoice.amountUnits ?? latestInvoice.amountWei;
    $('#invoiceAmount').textContent = formatUnitsExact(units, decimals); $('#invoiceAsset').textContent = latestInvoice.asset; $('#invoiceRecipient').textContent = latestInvoice.recipient; $('#invoiceTokenContract').textContent = latestInvoice.tokenContract ? `Token contract: ${latestInvoice.tokenContract}` : 'Native ETH payment'; $('#invoiceDetails').hidden = false;
    paymentMessage(benefit === 'holder_discount' ? 'Holder eligibility was rechecked. The 20% discount is reflected in this exact invoice; review it in your wallet.' : 'Review the exact amount in your wallet and approve the transaction.', true);
    const sendAccount = await ensureWalletContext(wallet, invoiceAccount, true);
    if (scan !== latestScan || invoice !== latestInvoice) return;
    transaction.from = sendAccount;
    const txHash = await wallet.request({ method: 'eth_sendTransaction', params: [transaction] });
    savePendingPayment({ scanId: scan.scanId, invoice, txHash });
    if (scan !== latestScan || invoice !== latestInvoice) return;
    try { await verifyAndDeliver(txHash); } catch (error) { recoveryError(error); }
  } catch (error) { paymentMessage(error instanceof Error ? error.message : 'Wallet payment failed.'); }
  finally { button.disabled = false; }
});

$('#retrieveReport')?.addEventListener('click', async () => {
  const pending = tabPayment ?? loadPendingPayment();
  if (!pending || pending.invoice.invoiceId !== latestInvoice?.invoiceId) return;
  try { await verifyAndDeliver(pending.txHash); }
  catch (error) { recoveryError(error); }
});
const recoveryError = (error) => {
  $('#walletPaymentStatus').textContent = 'Report unavailable. Check the existing payment before paying again.';
  $('#retrieveReport').hidden = false;
  paymentMessage(error instanceof Error ? error.message : 'Payment verification failed.');
};
// Resume after a page reload or closed tab: the payment may already be on-chain, so re-verify instead of losing access.
(async () => {
  const pending = tabPayment ?? loadPendingPayment();
  if (!pending || latestInvoice || location.protocol === 'file:') return;
  tabPayment = pending;
  latestInvoice = pending.invoice; latestScan = latestScan ?? { scanId: pending.scanId };
  $('#paymentPanel').hidden = false;
  $('#paymentHeading').textContent = 'Recover your payment';
  $('#invoiceDetails').hidden = false;
  $('#invoiceAmount').textContent = formatUnitsExact(latestInvoice.amountUnits ?? latestInvoice.amountWei, Number(latestInvoice.tokenDecimals ?? 18));
  $('#invoiceAsset').textContent = latestInvoice.asset;
  $('#invoiceRecipient').textContent = latestInvoice.recipient;
  paymentMessage('A previous payment was found. Re-checking it on Robinhood Chain…', true);
  try { await verifyAndDeliver(pending.txHash); } catch (error) { recoveryError(error); }
})();
