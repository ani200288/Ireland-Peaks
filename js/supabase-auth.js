/* PeakLog Supabase auth and per-user summit progress. */
(() => {
  'use strict';

  const SUPABASE_URL = 'https://ewcpzgopglgkhjgopfck.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_qjYjbMAYdzw4SJA-o0Clxg_ILMtPelb';
  const STORAGE_KEY = 'irelandClimbedNames';
  const controls = document.getElementById('accountControls');
  let currentUser = null;
  let client = null;
  let authModal = null;
  let applyingRemoteState = false;
  let persistTimer = null;
  let persistQueue = Promise.resolve();

  function readLocalClimbs() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      return Array.isArray(parsed) ? [...new Set(parsed.filter(name => typeof name === 'string'))] : [];
    } catch (error) {
      console.warn('Could not read saved climbed peaks.', error);
      return [];
    }
  }

  function announceAuthReady() {
    window.peakLogUser = currentUser;
    window.dispatchEvent(new CustomEvent('peaklog:auth-ready', { detail: { user: currentUser } }));
  }

  function showMessage(message, isError = false) {
    const feedback = document.getElementById('accountFeedback');
    if (!feedback) return;
    feedback.textContent = message;
    feedback.className = `small mt-3 mb-0 ${isError ? 'text-danger' : 'text-success'}`;
  }

  function setMode(mode) {
    const registering = mode === 'signup';
    const title = document.getElementById('accountModalTitle');
    const submit = document.getElementById('accountSubmit');
    const password = document.getElementById('accountPassword');
    if (title) title.textContent = registering ? 'Create your PeakLog account' : 'Sign in to PeakLog';
    if (submit) submit.textContent = registering ? 'Register' : 'Sign in';
    if (password) password.autocomplete = registering ? 'new-password' : 'current-password';
    showMessage(registering
      ? 'Your climbs and private peak memories stay in your account.'
      : 'Sign in to access your saved climbs and private peak memories.');
  }

  function createAuthModal() {
    const modal = document.createElement('div');
    modal.className = 'modal fade';
    modal.id = 'accountModal';
    modal.tabIndex = -1;
    modal.setAttribute('aria-labelledby', 'accountModalTitle');
    modal.setAttribute('aria-hidden', 'true');
    modal.innerHTML = `
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content">
          <div class="modal-header">
            <h2 class="modal-title h5" id="accountModalTitle">PeakLog account</h2>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
          </div>
          <div class="modal-body">
            <section id="signedOutPanel">
              <div class="btn-group btn-group-sm mb-3" role="group" aria-label="Account action">
                <button type="button" class="btn btn-outline-secondary" id="showSignIn">Sign in</button>
                <button type="button" class="btn btn-outline-secondary" id="showRegister">Register</button>
              </div>
              <form id="accountForm">
                <label class="form-label" for="accountEmail">Email</label>
                <input class="form-control" id="accountEmail" type="email" autocomplete="email" required>
                <label class="form-label mt-3" for="accountPassword">Password</label>
                <input class="form-control" id="accountPassword" type="password" autocomplete="current-password" required>
                <p id="accountFeedback" class="small mt-3 mb-0" role="status" aria-live="polite"></p>
                <button class="btn btn-alpine mt-3" id="accountSubmit" type="submit">Sign in</button>
              </form>
            </section>
            <section id="signedInPanel" class="d-none">
              <p class="mb-1">Signed in as</p>
              <p id="accountEmailLabel" class="fw-semibold"></p>
              <p class="small text-muted">Your climbed peaks are saved to this account and synced across devices.</p>
              <button type="button" class="btn btn-outline-danger" id="accountSignOut">Sign out</button>
            </section>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modal);
    return modal;
  }

  const modalElement = createAuthModal();
  if (window.bootstrap?.Modal) authModal = new window.bootstrap.Modal(modalElement);

  document.getElementById('showSignIn')?.addEventListener('click', () => setMode('signin'));
  document.getElementById('showRegister')?.addEventListener('click', () => setMode('signup'));

  function renderAccount() {
    if (!controls) return;
    controls.replaceChildren();
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-warning shadow';
    button.textContent = currentUser ? 'My account' : 'Sign in / Register';
    button.addEventListener('click', () => {
      document.getElementById('signedInPanel')?.classList.toggle('d-none', !currentUser);
      document.getElementById('signedOutPanel')?.classList.toggle('d-none', Boolean(currentUser));
      if (currentUser) {
        document.getElementById('accountModalTitle').textContent = 'Your PeakLog account';
        document.getElementById('accountEmailLabel').textContent = currentUser.email || 'Signed in';
      } else setMode('signin');
      authModal?.show();
    });
    controls.appendChild(button);
  }

  async function fetchRemoteClimbs(userId) {
    const { data, error } = await client
      .from('climbed_peaks')
      .select('peak_name')
      .eq('user_id', userId);
    if (error) throw error;
    return (data || []).map(row => row.peak_name).filter(name => typeof name === 'string');
  }

  function queueProgressSave() {
    if (!client || !currentUser || applyingRemoteState) return;
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      const userId = currentUser?.id;
      if (!userId) return;
      const desired = readLocalClimbs();
      persistQueue = persistQueue
        .then(async () => {
          if (!client || currentUser?.id !== userId) return;
          if (desired.length) {
            const rows = desired.map(peak_name => ({ user_id: userId, peak_name }));
            const { error } = await client.from('climbed_peaks').upsert(rows, { onConflict: 'user_id,peak_name' });
            if (error) throw error;
          }
          const remote = await fetchRemoteClimbs(userId);
          const obsolete = remote.filter(name => !desired.includes(name));
          for (const name of obsolete) {
            const { error } = await client.from('climbed_peaks').delete().eq('user_id', userId).eq('peak_name', name);
            if (error) throw error;
          }
        })
        .catch(error => console.error('Could not sync climbed peaks to your account:', error));
    }, 250);
  }

  // App progress is stored locally so it remains immediate and usable offline.
  // Intercept writes to the app's single progress key to synchronize same-tab changes.
  const nativeSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    const result = nativeSetItem.call(this, key, value);
    if (this === window.localStorage && key === STORAGE_KEY) queueProgressSave();
    return result;
  };

  async function hydrateProgress(userId) {
    const localNames = readLocalClimbs();
    const remoteNames = await fetchRemoteClimbs(userId);
    // Merge rather than overwrite: an empty/new account row set must not erase
    // climbs the user has already logged in this browser.
    const merged = [...new Set([...remoteNames, ...localNames])];
    applyingRemoteState = true;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
      window.syncClimbedPeaks?.(merged);
    } finally {
      applyingRemoteState = false;
    }
    if (merged.length !== remoteNames.length) queueProgressSave();
  }

  document.getElementById('accountForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    const submitButton = document.getElementById('accountSubmit');
    const email = document.getElementById('accountEmail').value.trim();
    const password = document.getElementById('accountPassword').value;
    const registering = submitButton.textContent === 'Register';
    submitButton.disabled = true;
    try {
      if (!client) throw new Error('Account service is not ready. Please refresh and try again.');
      const result = registering
        ? await client.auth.signUp({ email, password, options: { emailRedirectTo: new URL('./index.html', window.location.href).href } })
        : await client.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      if (registering && !result.data.session) {
        showMessage('Registration received. Check your email and confirm your address, then sign in.');
      } else location.reload();
    } catch (error) {
      showMessage(error.message || 'Authentication failed. Please try again.', true);
    } finally {
      submitButton.disabled = false;
    }
  });

  document.getElementById('accountSignOut')?.addEventListener('click', async () => {
    try {
      await client?.auth.signOut();
      localStorage.removeItem(STORAGE_KEY);
      location.reload();
    } catch (error) {
      showMessage(error.message || 'Could not sign out.', true);
    }
  });

  async function initialize() {
    if (controls) {
      controls.className = 'peaklog-account-control';
      controls.style.cssText = 'position:fixed;right:1rem;bottom:1rem;z-index:1030;';
      document.body.appendChild(controls);
    }
    renderAccount();
    if (!window.supabase || typeof window.supabase.createClient !== 'function' || !authModal) {
      announceAuthReady();
      return;
    }

    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
    window.peakLogSupabase = client;
    try {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      currentUser = data.session?.user || null;
      announceAuthReady();
      renderAccount();
      if (currentUser) await hydrateProgress(currentUser.id);
    } catch (error) {
      console.error('PeakLog authentication/progress initialization failed:', error);
      announceAuthReady();
    }

    client.auth.onAuthStateChange((event, session) => {
      const nextUser = session?.user || null;
      if (nextUser?.id === currentUser?.id) return;
      currentUser = nextUser;
      announceAuthReady();
      renderAccount();
      if (currentUser) {
        void hydrateProgress(currentUser.id).catch(error => {
          console.error('Could not load climbed peaks from your account:', error);
        });
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else void initialize();
})();
