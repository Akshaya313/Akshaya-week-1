const state = {
  user: null,
  csrfToken: '',
  currentView: 'home', // 'home', 'login', 'register', 'merchant-profile', 'customer-dashboard', 'merchant-dashboard', 'admin-dashboard', 'order-details', 'checkout'
  selectedMerchantId: null,
  selectedServiceId: null,
  selectedOrderId: null,
  merchantsPage: 1,
  searchQuery: '',
  searchCategory: ''
};

// Alert notifications helper
function showAlert(message, type = 'success') {
  const container = document.getElementById('alert-wrapper');
  if (!container) return;
  container.innerHTML = `
    <div class="alert ${type} fade-in">
      <span>${type === 'success' ? '✓' : '✕'} ${escapeHtml(message)}</span>
    </div>
  `;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  setTimeout(() => {
    container.innerHTML = '';
  }, 6000);
}

// Utility to escape HTML variables
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Fetch helper with CSRF propagation
async function apiFetch(url, options = {}) {
  options.headers = options.headers || {};
  if (state.csrfToken) {
    options.headers['x-csrf-token'] = state.csrfToken;
  }
  if (!(options.body instanceof FormData) && typeof options.body === 'object') {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }

  const response = await fetch(url, options);
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || 'Something went wrong.');
  }

  // Update CSRF token if returned in response
  if (data.csrfToken) {
    state.csrfToken = data.csrfToken;
  }

  return data;
}

// Check logged in user status on startup
async function initSession() {
  try {
    const data = await apiFetch('/api/auth/me');
    if (data.user) {
      state.user = data.user;
    }
  } catch (err) {
    console.warn('No active session.');
  }
  setupListeners();
  navigate('home');
}

// Navigation flow control
function navigate(view, params = {}) {
  state.currentView = view;
  if (params.merchantId) state.selectedMerchantId = params.merchantId;
  if (params.serviceId) state.selectedServiceId = params.serviceId;
  if (params.orderId) state.selectedOrderId = params.orderId;

  // Clear alerts on page switch
  const container = document.getElementById('alert-wrapper');
  if (container) container.innerHTML = '';

  updateNav();
  renderView();
}

function updateNav() {
  const navContainer = document.getElementById('navigation-links');
  if (!navContainer) return;

  let links = `<a href="#" data-view="home" class="nav-link">Home</a>`;

  if (state.user) {
    const role = state.user.role;
    if (role === 'merchant') {
      links += `<a href="#" data-view="merchant-dashboard" class="nav-link font-semibold">Merchant Dashboard</a>`;
    } else if (role === 'customer') {
      links += `<a href="#" data-view="customer-dashboard" class="nav-link font-semibold">My Bookings</a>`;
    } else if (role === 'admin') {
      links += `<a href="#" data-view="admin-dashboard" class="nav-link font-semibold">Admin Console</a>`;
    }
    links += `
      <span class="user-badge">${escapeHtml(state.user.name)} (${escapeHtml(role)})</span>
      <a href="#" id="logout-btn" class="nav-link button secondary-btn">Logout</a>
    `;
  } else {
    links += `
      <a href="#" data-view="login" class="nav-link">Login</a>
      <a href="#" data-view="register" class="nav-link button accent-btn">Sign Up</a>
    `;
  }

  navContainer.innerHTML = links;

  // Re-bind navigation link listeners
  navContainer.querySelectorAll('.nav-link').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const targetView = link.getAttribute('data-view');
      if (targetView) navigate(targetView);
    });
  });

  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/auth/logout', { method: 'POST' });
        state.user = null;
        state.csrfToken = '';
        showAlert('Logged out successfully.');
        navigate('home');
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });
  }
}

function setupListeners() {
  document.getElementById('logo-link').addEventListener('click', (e) => {
    e.preventDefault();
    navigate('home');
  });
}

// Router render engine
async function renderView() {
  const appContainer = document.getElementById('app');
  appContainer.innerHTML = `
    <div class="loader-container">
      <div class="loader"></div>
    </div>
  `;

  try {
    switch (state.currentView) {
      case 'home':
        await renderHomeView(appContainer);
        break;
      case 'login':
        renderLoginView(appContainer);
        break;
      case 'register':
        renderRegisterView(appContainer);
        break;
      case 'merchant-profile':
        await renderMerchantProfileView(appContainer);
        break;
      case 'customer-dashboard':
        await renderCustomerDashboardView(appContainer);
        break;
      case 'merchant-dashboard':
        await renderMerchantDashboardView(appContainer);
        break;
      case 'admin-dashboard':
        await renderAdminDashboardView(appContainer);
        break;
      case 'checkout':
        await renderCheckoutView(appContainer);
        break;
      case 'order-details':
        await renderOrderDetailsView(appContainer);
        break;
      default:
        appContainer.innerHTML = `<div class="panel text-center"><h2>Page Not Found</h2><a href="#" onclick="navigate('home')">Go home</a></div>`;
    }
  } catch (err) {
    appContainer.innerHTML = `
      <div class="panel text-center error-panel fade-in">
        <h2>Failed to load view</h2>
        <p>${escapeHtml(err.message)}</p>
        <button class="button" onclick="navigate('home')">Return Home</button>
      </div>
    `;
  }
}

// --- VIEW RENDERING FUNCTIONS ---

// 1. HOME VIEW
async function renderHomeView(container) {
  const params = new URLSearchParams({
    q: state.searchQuery,
    category: state.searchCategory,
    page: state.merchantsPage,
    limit: 6
  });

  const data = await apiFetch(`/api/merchants?${params.toString()}`);

  const categoriesOptions = (data.categories || []).map(cat => 
    `<option value="${escapeHtml(cat)}" ${cat === state.searchCategory ? 'selected' : ''}>${escapeHtml(cat)}</option>`
  ).join('');

  const merchantCards = data.merchants.length ? data.merchants.map(merchant => `
    <article class="card merchant-card fade-in">
      <div class="card-top">
        <div>
          <h3>${escapeHtml(merchant.name)}</h3>
          <span class="pill-category">${escapeHtml(merchant.category || 'General')}</span>
        </div>
      </div>
      <p class="card-desc">${escapeHtml(merchant.description || 'Trusted local professional ready to help.')}</p>
      <div class="card-footer">
        <span class="muted font-sm">📅 ${escapeHtml(merchant.availability || 'Flexible')}</span>
        <button class="button view-profile-btn" data-id="${merchant.id}">View Profile</button>
      </div>
    </article>
  `).join('') : `
    <div class="panel text-center full-width-grid">
      <p class="muted">No merchants matched your search. Try adjusting your filters.</p>
    </div>
  `;

  const paginationHtml = data.totalPages > 1 ? `
    <div class="pagination flex-center">
      <button class="button secondary-btn" id="prev-page-btn" ${data.page <= 1 ? 'disabled' : ''}>Previous</button>
      <span class="muted">Page ${data.page} of ${data.totalPages}</span>
      <button class="button secondary-btn" id="next-page-btn" ${data.page >= data.totalPages ? 'disabled' : ''}>Next</button>
    </div>
  ` : '';

  container.innerHTML = `
    <section class="hero text-center">
      <div class="hero-content">
        <span class="eyebrow">Local Marketplace Platform</span>
        <h1>Discover and book premium services instantly</h1>
        <p class="muted">Secure online checkout, verified client reviews, and direct merchant booking scheduling.</p>
      </div>
      <form id="search-form" class="search-box">
        <input type="text" id="search-input" placeholder="Search by name, bio, specialty..." value="${escapeHtml(state.searchQuery)}" />
        <select id="category-filter">
          <option value="">All Categories</option>
          ${categoriesOptions}
        </select>
        <button type="submit" class="button">Search</button>
      </form>
    </section>

    <section class="section-title-wrap">
      <h2>Featured Professionals</h2>
      <p class="muted">${data.totalCount} active merchants ready to support you</p>
    </section>

    <div class="grid">${merchantCards}</div>
    ${paginationHtml}
  `;

  // Bind home events
  document.getElementById('search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.searchQuery = document.getElementById('search-input').value;
    state.searchCategory = document.getElementById('category-filter').value;
    state.merchantsPage = 1;
    renderView();
  });

  container.querySelectorAll('.view-profile-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      navigate('merchant-profile', { merchantId: btn.getAttribute('data-id') });
    });
  });

  const prevBtn = document.getElementById('prev-page-btn');
  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      state.merchantsPage--;
      renderView();
    });
  }

  const nextBtn = document.getElementById('next-page-btn');
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      state.merchantsPage++;
      renderView();
    });
  }
}

// 2. LOGIN VIEW
function renderLoginView(container) {
  container.innerHTML = `
    <section class="panel auth-panel fade-in">
      <div class="auth-header text-center">
        <h2>Welcome Back</h2>
        <p class="muted">Enter credentials to view your dashboards</p>
      </div>
      <form id="login-form" class="stacked-form">
        <div class="form-group">
          <label>Email Address</label>
          <input type="email" id="login-email" required placeholder="name@domain.com" />
        </div>
        <div class="form-group">
          <label>Password</label>
          <input type="password" id="login-password" required placeholder="••••••••" />
        </div>
        <button type="submit" class="button full-width">Sign In</button>
      </form>
      <div class="auth-footer text-center">
        <p class="muted">Need a merchant or customer account? <a href="#" id="to-register">Create an Account</a></p>
      </div>
    </section>
  `;

  document.getElementById('to-register').addEventListener('click', (e) => {
    e.preventDefault();
    navigate('register');
  });

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value;
    const password = document.getElementById('login-password').value;

    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: { email, password }
      });
      state.user = data.user;
      showAlert(`Welcome back, ${state.user.name}!`);
      
      if (state.user.role === 'merchant') {
        navigate('merchant-dashboard');
      } else if (state.user.role === 'customer') {
        navigate('customer-dashboard');
      } else {
        navigate('admin-dashboard');
      }
    } catch (err) {
      showAlert(err.message, 'error');
    }
  });
}

// 3. REGISTER VIEW
function renderRegisterView(container) {
  container.innerHTML = `
    <section class="panel auth-panel fade-in">
      <div class="auth-header text-center">
        <h2>Create an Account</h2>
        <p class="muted">Sign up today and get access to the marketplace platform</p>
      </div>
      <form id="register-form" class="stacked-form">
        <div class="form-group">
          <label>Full Name</label>
          <input type="text" id="reg-name" required placeholder="Alex Johnson" />
        </div>
        <div class="form-group">
          <label>Email Address</label>
          <input type="email" id="reg-email" required placeholder="alex@company.com" />
        </div>
        <div class="form-group">
          <label>Password</label>
          <input type="password" id="reg-password" required placeholder="Minimum 6 characters" />
        </div>
        <div class="form-group">
          <label>User Role</label>
          <select id="reg-role" required>
            <option value="customer">Customer (Book services)</option>
            <option value="merchant">Merchant (Offer services)</option>
          </select>
        </div>

        <!-- Merchant Specific Details Panel -->
        <div id="merchant-additional-fields" style="display:none;" class="panel sub-panel">
          <h4>Business Details</h4>
          <div class="form-group">
            <label>Service Category</label>
            <input type="text" id="reg-category" placeholder="Home, Beauty, Fitness, Tutoring..." />
          </div>
          <div class="form-group">
            <label>Bio / Description</label>
            <textarea id="reg-desc" rows="3" placeholder="Describe your experience and work services..."></textarea>
          </div>
          <div class="form-group">
            <label>Availability Hours</label>
            <input type="text" id="reg-availability" placeholder="Mon-Fri 9AM-5PM, Weekends, etc." />
          </div>
        </div>

        <button type="submit" class="button full-width">Complete Registration</button>
      </form>
      <div class="auth-footer text-center">
        <p class="muted">Already registered? <a href="#" id="to-login">Log In Instead</a></p>
      </div>
    </section>
  `;

  document.getElementById('to-login').addEventListener('click', (e) => {
    e.preventDefault();
    navigate('login');
  });

  const roleSelect = document.getElementById('reg-role');
  const merchantFields = document.getElementById('merchant-additional-fields');

  roleSelect.addEventListener('change', () => {
    if (roleSelect.value === 'merchant') {
      merchantFields.style.display = 'block';
    } else {
      merchantFields.style.display = 'none';
    }
  });

  document.getElementById('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('reg-name').value;
    const email = document.getElementById('reg-email').value;
    const password = document.getElementById('reg-password').value;
    const role = roleSelect.value;
    const category = document.getElementById('reg-category').value;
    const description = document.getElementById('reg-desc').value;
    const availability = document.getElementById('reg-availability').value;

    try {
      const data = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: { name, email, password, role, category, description, availability }
      });
      state.user = data.user;
      showAlert(`Account created! Welcome, ${state.user.name}!`);

      if (state.user.role === 'merchant') {
        navigate('merchant-dashboard');
      } else {
        navigate('customer-dashboard');
      }
    } catch (err) {
      showAlert(err.message, 'error');
    }
  });
}

// 4. MERCHANT PROFILE VIEW
async function renderMerchantProfileView(container) {
  const data = await apiFetch(`/api/merchants/${state.selectedMerchantId}`);
  const m = data.merchant;
  const stats = data.stats;

  const servicesList = data.services.length ? data.services.map(svc => `
    <li class="list-item flex-between">
      <div>
        <strong>${escapeHtml(svc.title)}</strong>
        <p class="muted font-sm">${escapeHtml(svc.description || 'No description provided')}</p>
        <span class="pill-category font-xs">${escapeHtml(svc.duration || 'Flexible')}</span>
      </div>
      <div class="price-action-wrap">
        <span class="price-lbl">$${Number(svc.price).toFixed(2)}</span>
        ${state.user?.role === 'customer' 
          ? `<button class="button book-svc-btn" data-svc-id="${svc.id}">Book</button>` 
          : state.user 
            ? `<span class="muted font-xs">Log in as Customer to book</span>`
            : `<button class="button secondary-btn to-login-btn">Log in to Book</button>`}
      </div>
    </li>
  `).join('') : '<li class="list-item text-center muted">No services offered yet.</li>';

  const reviewsList = data.reviews.length ? data.reviews.map(rev => `
    <li class="list-item">
      <div class="flex-between">
        <strong>${escapeHtml(rev.customer_name)}</strong>
        <span class="rating-badge">★ ${rev.rating}/5</span>
      </div>
      <p class="muted font-sm" style="margin-top: 0.25rem;">${escapeHtml(rev.comment || 'No feedback shared')}</p>
      <span class="font-xs muted">${new Date(rev.created_at).toLocaleDateString()}</span>
    </li>
  `).join('') : '<li class="list-item text-center muted">No client reviews yet. Be the first to leave one!</li>';

  const reviewFormHtml = state.user?.role === 'customer' ? `
    <div class="panel sub-panel" style="margin-top: 1.5rem;">
      <h3>Submit a Review</h3>
      <form id="review-form" class="stacked-form">
        <div class="form-group">
          <label>Rating (1-5 Stars)</label>
          <select id="rev-rating" required>
            <option value="5">★★★★★ (5/5)</option>
            <option value="4">★★★★☆ (4/5)</option>
            <option value="3">★★★☆☆ (3/5)</option>
            <option value="2">★★☆☆☆ (2/5)</option>
            <option value="1">★☆☆☆☆ (1/5)</option>
          </select>
        </div>
        <div class="form-group">
          <label>Comments</label>
          <textarea id="rev-comment" rows="3" placeholder="Share your experience working with this merchant..." required></textarea>
        </div>
        <button type="submit" class="button">Submit Review</button>
      </form>
    </div>
  ` : '';

  container.innerHTML = `
    <div class="panel profile-header fade-in">
      <div class="flex-between profile-flex-wrap">
        <div>
          <span class="eyebrow">${escapeHtml(m.category || 'General')}</span>
          <h2>${escapeHtml(m.name)}</h2>
          <p class="muted">${escapeHtml(m.description || 'Professional merchant.')}</p>
          <p class="font-sm" style="margin-top:0.5rem;">Availability: <strong>${escapeHtml(m.availability)}</strong></p>
        </div>
        <div class="stats-grid">
          <div class="stat-card"><strong>${stats.totalOrders}</strong><span>Bookings</span></div>
          <div class="stat-card"><strong>${stats.averageRating}</strong><span>Rating</span></div>
          <div class="stat-card"><strong>${stats.reviewCount}</strong><span>Reviews</span></div>
        </div>
      </div>
    </div>

    <section class="grid two-col" style="margin-top: 2rem;">
      <div class="panel">
        <h3>Offered Services</h3>
        <ul class="stack-list">${servicesList}</ul>
      </div>
      <div class="panel">
        <h3>Customer Reviews</h3>
        <ul class="stack-list">${reviewsList}</ul>
        ${reviewFormHtml}
      </div>
    </section>
  `;

  // Bind actions
  container.querySelectorAll('.book-svc-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      navigate('checkout', {
        merchantId: state.selectedMerchantId,
        serviceId: btn.getAttribute('data-svc-id')
      });
    });
  });

  container.querySelectorAll('.to-login-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      navigate('login');
    });
  });

  const revForm = document.getElementById('review-form');
  if (revForm) {
    revForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const rating = document.getElementById('rev-rating').value;
      const comment = document.getElementById('rev-comment').value;

      try {
        await apiFetch('/api/reviews', {
          method: 'POST',
          body: { merchantId: m.id, rating, comment }
        });
        showAlert('Review submitted! Thank you.');
        renderView();
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });
  }
}

// 5. CHECKOUT VIEW
async function renderCheckoutView(container) {
  if (!state.user || state.user.role !== 'customer') {
    showAlert('Please log in as Customer to checkout.', 'error');
    navigate('login');
    return;
  }

  const data = await apiFetch(`/api/merchants/${state.selectedMerchantId}`);
  const s = data.services.find(svc => svc.id === state.selectedServiceId);
  const m = data.merchant;

  if (!s) {
    showAlert('Service not found.', 'error');
    navigate('home');
    return;
  }

  container.innerHTML = `
    <section class="panel auth-panel fade-in">
      <div class="auth-header text-center">
        <h2>Confirm Booking Checkout</h2>
        <p class="muted">Review booking details and execute payment</p>
      </div>

      <div class="receipt-summary">
        <div class="summary-item"><strong>Service:</strong> <span>${escapeHtml(s.title)}</span></div>
        <div class="summary-item"><strong>Merchant:</strong> <span>${escapeHtml(m.name)}</span></div>
        <div class="summary-item"><strong>Duration:</strong> <span>${escapeHtml(s.duration || 'Flexible')}</span></div>
        <div class="summary-item summary-total"><strong>Amount Due:</strong> <span>$${Number(s.price).toFixed(2)}</span></div>
      </div>

      <form id="checkout-form" class="stacked-form" style="margin-top: 1.5rem;">
        <div class="form-group">
          <label>Your Name (for booking)</label>
          <input type="text" id="chk-name" required value="${escapeHtml(state.user.name)}" />
        </div>
        <div class="form-group">
          <label>Email Address</label>
          <input type="email" id="chk-email" required value="${escapeHtml(state.user.email)}" />
        </div>
        
        <div class="form-group">
          <label>Payment Method</label>
          <p class="muted font-xs" style="margin-bottom:0.5rem;">Stripe testing is active. Real Stripe cards require processes. Test credentials simulated.</p>
          <input type="text" id="chk-stripe-pm" placeholder="Stripe Payment Method ID (Optional)" />
        </div>

        <button type="submit" class="button full-width">Authorize & Book Now</button>
      </form>
    </section>
  `;

  document.getElementById('checkout-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const customerName = document.getElementById('chk-name').value;
    const customerEmail = document.getElementById('chk-email').value;
    const paymentMethodId = document.getElementById('chk-stripe-pm').value;

    try {
      const result = await apiFetch('/api/orders', {
        method: 'POST',
        body: {
          merchantId: m.id,
          serviceId: s.id,
          customerName,
          customerEmail,
          paymentMethodId
        }
      });
      showAlert('Payment intent authorized! Booking confirmed.');
      navigate('order-details', { orderId: result.orderId });
    } catch (err) {
      showAlert(err.message, 'error');
    }
  });
}

// 6. ORDER DETAILS / RECEIPT VIEW
async function renderOrderDetailsView(container) {
  const data = await apiFetch(`/api/orders/${state.selectedOrderId}`);
  const order = data.order;
  const merchant = data.merchant;

  const orderDate = new Date(order.created_at).toLocaleString();

  let actionPanel = '';

  if (state.user?.role === 'customer' && order.dispute_status === 'none' && order.status !== 'cancelled') {
    actionPanel = `
      <div class="panel sub-panel dispute-box fade-in" style="margin-top: 1.5rem;">
        <h3>Dispute Booking</h3>
        <p class="muted font-sm">Unsatisfied with the work or need cancellation dispute? Describe your concern to an Admin.</p>
        <form id="dispute-form" class="stacked-form">
          <div class="form-group">
            <textarea id="disp-reason" rows="3" placeholder="Reason for dispute..." required></textarea>
          </div>
          <button type="submit" class="button danger">File Dispute</button>
        </form>
      </div>
    `;
  } else if (state.user?.role === 'merchant') {
    actionPanel = `
      <div class="panel sub-panel appointment-box fade-in" style="margin-top: 1.5rem;">
        <h3>Manage Booking Schedule</h3>
        <form id="status-update-form" class="stacked-form">
          <div class="form-group">
            <label>Update Appointment Status</label>
            <select id="upd-status">
              <option value="pending" ${order.status === 'pending' ? 'selected' : ''}>Pending</option>
              <option value="confirmed" ${order.status === 'confirmed' ? 'selected' : ''}>Confirmed</option>
              <option value="in-progress" ${order.status === 'in-progress' ? 'selected' : ''}>In Progress</option>
              <option value="completed" ${order.status === 'completed' ? 'selected' : ''}>Completed</option>
              <option value="cancelled" ${order.status === 'cancelled' ? 'selected' : ''}>Cancelled</option>
            </select>
          </div>
          <div class="form-group">
            <label>Status Notes</label>
            <textarea id="upd-notes" rows="2" placeholder="Schedule times, location notes, instructions...">${escapeHtml(order.notes)}</textarea>
          </div>
          <button type="submit" class="button">Save Appointment Update</button>
        </form>
      </div>
    `;
  }

  const disputeBanner = order.dispute_status !== 'none' ? `
    <div class="alert error" style="margin-bottom:1.5rem;">
      ⚠️ Dispute active: "${escapeHtml(order.dispute_reason)}" (Status: ${escapeHtml(order.dispute_status)})
    </div>
  ` : '';

  container.innerHTML = `
    <section class="panel receipt-card fade-in">
      ${disputeBanner}
      <div class="receipt-header">
        <h2>Booking Receipt</h2>
        <span class="receipt-date">${orderDate}</span>
      </div>
      
      <div class="receipt-id">Order ID: <code>${order.id}</code></div>

      <div class="receipt-grid">
        <div>
          <h4>Service Details</h4>
          <p><strong>${escapeHtml(order.service_title)}</strong></p>
          <p class="muted font-sm">Merchant: ${escapeHtml(merchant?.name)} (${escapeHtml(merchant?.category)})</p>
        </div>
        <div>
          <h4>Client Details</h4>
          <p><strong>${escapeHtml(order.customer_name)}</strong></p>
          <p class="muted font-sm">${escapeHtml(order.customer_email)}</p>
        </div>
        <div>
          <h4>Payment Info</h4>
          <p><strong>Status:</strong> <span class="pill-category">${escapeHtml(order.payment_status.toUpperCase())}</span></p>
          <p class="muted font-xs">Transaction Ref: ${escapeHtml(order.payment_id)}</p>
        </div>
        <div>
          <h4>Appointment Status</h4>
          <p><strong>Status:</strong> <span class="pill-category status-${order.status}">${escapeHtml(order.status.toUpperCase())}</span></p>
        </div>
      </div>

      <div class="receipt-price-summary">
        <div class="flex-between">
          <span>Amount Booked</span>
          <strong>$${Number(order.price).toFixed(2)}</strong>
        </div>
      </div>

      ${order.notes ? `
        <div class="panel sub-panel" style="margin-top: 1rem;">
          <h5>Merchant Schedule Notes:</h5>
          <p class="font-sm muted">${escapeHtml(order.notes)}</p>
        </div>
      ` : ''}

      ${actionPanel}
    </section>
  `;

  // Bind dispute submission
  const dispForm = document.getElementById('dispute-form');
  if (dispForm) {
    dispForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const reason = document.getElementById('disp-reason').value;
      try {
        await apiFetch(`/api/orders/${order.id}/dispute`, {
          method: 'POST',
          body: { reason }
        });
        showAlert('Dispute opened. An administrator will review your case.');
        renderView();
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });
  }

  // Bind appointment status update
  const statForm = document.getElementById('status-update-form');
  if (statForm) {
    statForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const status = document.getElementById('upd-status').value;
      const notes = document.getElementById('upd-notes').value;

      try {
        await apiFetch(`/api/orders/${order.id}/status`, {
          method: 'PUT',
          body: { status, notes }
        });
        showAlert('Order appointment status updated successfully.');
        renderView();
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });
  }
}

// 7. CUSTOMER DASHBOARD
async function renderCustomerDashboardView(container) {
  const data = await apiFetch('/api/orders');
  const merchantsData = await apiFetch('/api/merchants?limit=4');

  const ordersList = data.orders.length ? data.orders.map(order => `
    <li class="list-item flex-between">
      <div>
        <strong>${escapeHtml(order.service_title)}</strong>
        <p class="muted font-xs">Order ID: ${order.id} • Status: <span class="font-bold status-${order.status}">${order.status.toUpperCase()}</span></p>
      </div>
      <div class="price-action-wrap">
        <span>$${Number(order.price).toFixed(2)}</span>
        <button class="button secondary-btn view-order-btn" data-order-id="${order.id}">View Receipt</button>
      </div>
    </li>
  `).join('') : '<li class="list-item text-center muted">No bookings yet. Discover merchants and start booking.</li>';

  const merchantsExplore = merchantsData.merchants.map(m => `
    <li class="list-item flex-between">
      <div>
        <strong>${escapeHtml(m.name)}</strong>
        <p class="muted font-xs">${escapeHtml(m.category)}</p>
      </div>
      <button class="button secondary-btn view-merchant-btn" data-id="${m.id}">Profile</button>
    </li>
  `).join('');

  container.innerHTML = `
    <section class="panel dashboard-header fade-in">
      <div>
        <p class="eyebrow">Customer Panel</p>
        <h2>Welcome back, ${escapeHtml(state.user.name)}</h2>
        <p class="muted">Manage all your scheduled bookings and explore trusted providers in one dashboard.</p>
      </div>
    </section>

    <div class="grid two-col" style="margin-top:2rem;">
      <div class="panel">
        <h3>Your Bookings</h3>
        <ul class="stack-list">${ordersList}</ul>
      </div>
      <div class="panel">
        <h3>Explore Providers</h3>
        <ul class="stack-list">${merchantsExplore}</ul>
        <button class="button full-width secondary-btn" style="margin-top:1rem;" onclick="navigate('home')">Search All Merchants</button>
      </div>
    </div>
  `;

  // Bind actions
  container.querySelectorAll('.view-order-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      navigate('order-details', { orderId: btn.getAttribute('data-order-id') });
    });
  });

  container.querySelectorAll('.view-merchant-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      navigate('merchant-profile', { merchantId: btn.getAttribute('data-id') });
    });
  });
}

// 8. MERCHANT DASHBOARD
async function renderMerchantDashboardView(container) {
  // Fetch merchant specific stats & details
  const profileData = await apiFetch(`/api/merchants/${state.user.id}`);
  const bookingsData = await apiFetch('/api/orders');

  const m = profileData.merchant;
  const stats = profileData.stats;
  const services = profileData.services;

  const servicesHtml = services.length ? services.map(svc => `
    <li class="list-item flex-between">
      <div>
        <strong>${escapeHtml(svc.title)}</strong>
        <p class="muted font-sm">${escapeHtml(svc.description || 'No description')}</p>
        <span class="muted font-xs">⌛ ${escapeHtml(svc.duration)}</span>
      </div>
      <div class="price-action-wrap">
        <span>$${Number(svc.price).toFixed(2)}</span>
        <button class="button danger del-svc-btn" data-id="${svc.id}">Delete</button>
      </div>
    </li>
  `).join('') : '<li class="list-item text-center muted">No services defined. Add one below!</li>';

  const ordersHtml = bookingsData.orders.length ? bookingsData.orders.map(order => `
    <li class="list-item flex-between">
      <div>
        <strong>${escapeHtml(order.service_title)}</strong>
        <p class="muted font-xs">Client: ${escapeHtml(order.customer_name)} • Status: <span class="font-bold status-${order.status}">${order.status.toUpperCase()}</span></p>
      </div>
      <button class="button secondary-btn view-order-btn" data-order-id="${order.id}">Manage Appointment</button>
    </li>
  `).join('') : '<li class="list-item text-center muted">No bookings received yet.</li>';

  container.innerHTML = `
    <section class="panel dashboard-header fade-in">
      <div class="flex-between profile-flex-wrap">
        <div>
          <p class="eyebrow">Merchant Panel</p>
          <h2>${escapeHtml(m.name)} Workspace</h2>
          <p class="muted">Manage service catalogs, client bookings, scheduling, and profile settings.</p>
        </div>
        <div class="stats-grid">
          <div class="stat-card"><strong>${stats.totalOrders}</strong><span>Total Bookings</span></div>
          <div class="stat-card"><strong>${stats.completedOrders}</strong><span>Completed</span></div>
          <div class="stat-card"><strong>${stats.averageRating}</strong><span>Rating</span></div>
        </div>
      </div>
    </section>

    <div class="grid two-col" style="margin-top: 2rem;">
      <div class="panel">
        <h3>Add Service Catalog Option</h3>
        <form id="add-service-form" class="stacked-form">
          <div class="form-group">
            <label>Service Title</label>
            <input type="text" id="svc-title" placeholder="Haircut, Consultation, Tutoring Lesson..." required />
          </div>
          <div class="form-group">
            <label>Price ($ USD)</label>
            <input type="number" id="svc-price" step="0.01" placeholder="49.99" required />
          </div>
          <div class="form-group">
            <label>Estimated Duration</label>
            <input type="text" id="svc-duration" placeholder="1 Hour, 45 Mins, Flexible..." />
          </div>
          <div class="form-group">
            <label>Short Description</label>
            <textarea id="svc-desc" rows="3" placeholder="Provide details on what is included..."></textarea>
          </div>
          <button type="submit" class="button">Create Service Option</button>
        </form>
      </div>

      <div class="panel">
        <h3>Update Profile Settings</h3>
        <form id="update-profile-form" class="stacked-form">
          <div class="form-group">
            <label>Specialty Category</label>
            <input type="text" id="prof-category" value="${escapeHtml(m.category)}" required />
          </div>
          <div class="form-group">
            <label>Business Description</label>
            <textarea id="prof-desc" rows="3" required>${escapeHtml(m.description)}</textarea>
          </div>
          <div class="form-group">
            <label>Availability Description</label>
            <input type="text" id="prof-availability" value="${escapeHtml(m.availability)}" required />
          </div>
          <button type="submit" class="button">Save Profile Updates</button>
        </form>
      </div>
    </div>

    <div class="grid two-col" style="margin-top: 2rem;">
      <div class="panel">
        <h3>Your Service Offerings</h3>
        <ul class="stack-list">${servicesHtml}</ul>
      </div>
      <div class="panel">
        <h3>Client Bookings List</h3>
        <ul class="stack-list">${ordersHtml}</ul>
      </div>
    </div>
  `;

  // Bind actions
  const addSvcForm = document.getElementById('add-service-form');
  if (addSvcForm) {
    addSvcForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = document.getElementById('svc-title').value;
      const price = document.getElementById('svc-price').value;
      const duration = document.getElementById('svc-duration').value;
      const description = document.getElementById('svc-desc').value;

      try {
        await apiFetch('/api/merchants/services', {
          method: 'POST',
          body: { title, price, duration, description }
        });
        showAlert('New service added to catalog!');
        renderView();
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });
  }

  const updProfForm = document.getElementById('update-profile-form');
  if (updProfForm) {
    updProfForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const category = document.getElementById('prof-category').value;
      const description = document.getElementById('prof-desc').value;
      const availability = document.getElementById('prof-availability').value;

      try {
        await apiFetch('/api/merchants/profile', {
          method: 'PUT',
          body: { category, description, availability }
        });
        showAlert('Profile updated successfully.');
        renderView();
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });
  }

  container.querySelectorAll('.del-svc-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (confirm('Are you sure you want to delete this service option?')) {
        try {
          await apiFetch(`/api/merchants/services/${btn.getAttribute('data-id')}`, {
            method: 'DELETE'
          });
          showAlert('Service deleted.');
          renderView();
        } catch (err) {
          showAlert(err.message, 'error');
        }
      }
    });
  });

  container.querySelectorAll('.view-order-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      navigate('order-details', { orderId: btn.getAttribute('data-order-id') });
    });
  });
}

// 9. ADMIN DASHBOARD
async function renderAdminDashboardView(container) {
  const stats = await apiFetch('/api/admin/stats');
  const accountsData = await apiFetch('/api/admin/users');
  const bookingsData = await apiFetch('/api/orders');

  const usersList = accountsData.users.map(u => `
    <li class="list-item flex-between">
      <div>
        <strong>${escapeHtml(u.name)}</strong>
        <p class="muted font-xs">${escapeHtml(u.email)} • Role: ${escapeHtml(u.role.toUpperCase())} ${u.role === 'merchant' ? `(${escapeHtml(u.category)})` : ''}</p>
        <span class="pill-category ${u.suspended ? 'status-cancelled' : 'status-completed'}">${u.suspended ? 'Suspended' : 'Active'}</span>
      </div>
      <button class="button ${u.suspended ? 'accent-btn' : 'danger'} toggle-suspend-btn" data-id="${u.id}">
        ${u.suspended ? 'Reactivate' : 'Suspend'}
      </button>
    </li>
  `).join('');

  const disputesList = bookingsData.orders.filter(o => o.dispute_status === 'open').map(order => `
    <li class="list-item">
      <div class="flex-between">
        <strong>Order: ${order.id}</strong>
        <span class="pill-category status-cancelled">DISPUTED</span>
      </div>
      <p class="font-sm" style="margin-top:0.25rem;"><strong>Service:</strong> ${escapeHtml(order.service_title)} ($${Number(order.price).toFixed(2)})</p>
      <p class="muted font-sm"><strong>Reason:</strong> "${escapeHtml(order.dispute_reason)}"</p>
      
      <div class="dispute-actions" style="margin-top:0.75rem;">
        <button class="button resolve-dispute-btn" data-order-id="${order.id}" data-res="complete">Mark Completed (Release Funds)</button>
        <button class="button danger resolve-dispute-btn" data-order-id="${order.id}" data-res="refund">Approve Refund (Cancel Order)</button>
      </div>
    </li>
  `).join('') || '<li class="list-item text-center muted">No active client disputes at this time.</li>';

  const allBookings = bookingsData.orders.map(o => `
    <tr class="table-row">
      <td><code>${o.id.substring(0, 8)}...</code></td>
      <td>${escapeHtml(o.service_title)}</td>
      <td>$${Number(o.price).toFixed(2)}</td>
      <td><span class="pill-category status-${o.status}">${o.status.toUpperCase()}</span></td>
      <td><span class="pill-category">${o.payment_status.toUpperCase()}</span></td>
      <td><button class="button secondary-btn view-order-btn" data-id="${o.id}">View</button></td>
    </tr>
  `).join('');

  container.innerHTML = `
    <section class="panel dashboard-header fade-in">
      <div class="flex-between profile-flex-wrap">
        <div>
          <p class="eyebrow">Admin Console</p>
          <h2>Marketplace Operations Control</h2>
          <p class="muted">Monitor merchants, process payment disputes, and manage user suspension access controls.</p>
        </div>
        <div class="stats-grid">
          <div class="stat-card"><strong>${stats.totalMerchants}</strong><span>Merchants</span></div>
          <div class="stat-card"><strong>${stats.totalCustomers}</strong><span>Customers</span></div>
          <div class="stat-card"><strong>$${Number(stats.totalRevenue).toFixed(2)}</strong><span>Total Revenue</span></div>
          <div class="stat-card"><strong>${stats.openDisputes}</strong><span>Active Disputes</span></div>
        </div>
      </div>
    </section>

    <div class="grid two-col" style="margin-top: 2rem;">
      <div class="panel">
        <h3>User Access Control</h3>
        <ul class="stack-list" style="max-height:400px; overflow-y:auto;">${usersList}</ul>
      </div>

      <div class="panel">
        <h3>Client Disputes</h3>
        <ul class="stack-list">${disputesList}</ul>
      </div>
    </div>

    <section class="panel" style="margin-top:2rem;">
      <h3>Platform Booking Log</h3>
      <div class="table-container">
        <table class="data-table">
          <thead>
            <tr>
              <th>Order ID</th>
              <th>Service</th>
              <th>Amount</th>
              <th>Booking Status</th>
              <th>Payment Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>${allBookings || '<tr><td colspan="6" class="text-center muted">No bookings found on the platform.</td></tr>'}</tbody>
        </table>
      </div>
    </section>
  `;

  // Bind admin actions
  container.querySelectorAll('.toggle-suspend-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const uId = btn.getAttribute('data-id');
      try {
        const res = await apiFetch(`/api/admin/suspend/${uId}`, { method: 'POST' });
        showAlert(`User suspension toggled. Account is now ${res.user.suspended ? 'Suspended' : 'Active'}.`);
        renderView();
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('.resolve-dispute-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const oId = btn.getAttribute('data-order-id');
      const resVal = btn.getAttribute('data-res');
      
      const confirmMsg = resVal === 'refund' 
        ? 'Are you sure you want to approve this refund and cancel the booking?'
        : 'Are you sure you want to resolve this dispute and mark the order completed?';

      if (confirm(confirmMsg)) {
        try {
          await apiFetch(`/api/admin/orders/${oId}/resolve-dispute`, {
            method: 'POST',
            body: { resolution: resVal }
          });
          showAlert(`Dispute resolved as ${resVal === 'refund' ? 'REFUNDED' : 'COMPLETED'}.`);
          renderView();
        } catch (err) {
          showAlert(err.message, 'error');
        }
      }
    });
  });

  container.querySelectorAll('.view-order-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      navigate('order-details', { orderId: btn.getAttribute('data-id') });
    });
  });
}

// Fire app bootstrapper
window.addEventListener('DOMContentLoaded', initSession);
