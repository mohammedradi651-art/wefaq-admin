/**
 * app.js - وحدة التحكم التفاعلية وعرض الصفحات للوحة تحكم "القحوم للسداد الإلكتروني"
 */

class AppController {
  constructor() {
    this.engine = window.accountingEngine;
    this.auth = window.authManager;
    this.provider = window.providerService;
    this.firebase = window.firebaseService;
    this.currentView = 'dashboard';
    this.chartInstance = null;
    this.init();
  }

  init() {
    this.bindGlobalEvents();
    this.checkAuthRoute();
    this.initTheme();
    this.autoSyncLiveServices();
  }

  async autoSyncLiveServices() {
    try {
      // مزامنة رصيد المزود (Star Mobile API) + مزامنة العملاء والعمليات (Firebase Firestore)
      const p1 = this.provider ? this.provider.queryBalance().catch(e => null) : Promise.resolve();
      const p2 = this.firebase ? this.firebase.syncAll().catch(e => null) : Promise.resolve();

      await Promise.allSettled([p1, p2]);

      // تحديث العرض الحالي
      this.navigate(this.currentView);
    } catch (e) {
      console.warn('Auto sync live services failed:', e);
    }
  }

  async syncFirebaseData(silent = false) {
    const btn = document.getElementById('firebaseSyncBtn');
    if (btn) btn.innerHTML = '<i class="fa-solid fa-arrows-rotate fa-spin"></i> جاري الجلب...';
    try {
      const res = await this.firebase.syncAll();
      if (!silent) {
        alert(`تم جلب بيانات فايربيس الحية بنجاح!\nعدد العملاء: ${res.customersCount}\nإجمالي رصيد العملاء: ${Number(res.totalCustomerBalance).toLocaleString()} ريال\nعدد عمليات المستخدمين: ${res.transactionsCount}`);
      }
      this.navigate(this.currentView);
    } catch (e) {
      if (!silent) alert(`تعذر الاتصال بفايربيس: ${e.message}`);
    } finally {
      if (btn) btn.innerHTML = '<i class="fa-solid fa-fire"></i> مزامنة فايربيس';
    }
  }

  formatNumber(val) {
    if (val === null || val === undefined || isNaN(val)) return '0';
    return Number(val).toLocaleString('en-US');
  }

  formatTime(date = new Date()) {
    const d = (date instanceof Date) ? date : new Date(date);
    const pad = (n) => String(n).padStart(2, '0');
    let hours = d.getHours();
    const minutes = pad(d.getMinutes());
    const seconds = pad(d.getSeconds());
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return `${pad(hours)}:${minutes}:${seconds} ${ampm}`;
  }

  initTheme() {
    const state = this.engine.getState();
    const savedTheme = state.settings.theme || 'light';
    const isDark = savedTheme === 'dark';
    if (isDark) {
      document.body.classList.add('dark-mode');
    } else {
      document.body.classList.remove('dark-mode');
    }
    const icon = document.getElementById('themeToggleBtn');
    if (icon) {
      icon.innerHTML = isDark ? '<i class="fa-solid fa-sun"></i>' : '<i class="fa-solid fa-moon"></i>';
    }
  }

  toggleTheme() {
    const isDark = document.body.classList.toggle('dark-mode');
    const state = this.engine.getState();
    state.settings.theme = isDark ? 'dark' : 'light';
    this.engine.saveState(state);
    const icon = document.getElementById('themeToggleBtn');
    if (icon) {
      icon.innerHTML = isDark ? '<i class="fa-solid fa-sun"></i>' : '<i class="fa-solid fa-moon"></i>';
    }
    if (this.currentView === 'dashboard') {
      this.initChart();
    }
  }

  checkAuthRoute() {
    const loginWrapper = document.getElementById('loginWrapper');
    const appContainer = document.getElementById('appContainer');

    if (!this.auth.isAuthenticated()) {
      if (loginWrapper) loginWrapper.style.display = 'flex';
      if (appContainer) appContainer.style.display = 'none';
    } else {
      if (loginWrapper) loginWrapper.style.display = 'none';
      if (appContainer) appContainer.style.display = 'flex';
      this.updateUserProfileUI();
      this.navigate(this.currentView);
    }
  }

  updateUserProfileUI() {
    const user = this.auth.getCurrentUser();
    if (!user) return;
    const nameEl = document.getElementById('sidebarUserName');
    const roleEl = document.getElementById('sidebarUserRole');
    const avatarEl = document.getElementById('sidebarUserAvatar');
    if (nameEl) nameEl.textContent = user.name;
    if (roleEl) roleEl.textContent = user.roleTitle || user.role;
    if (avatarEl) avatarEl.textContent = user.name.charAt(0);
  }

  bindGlobalEvents() {
    // تسجيل الدخول
    const loginForm = document.getElementById('loginForm');
    if (loginForm) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const phone = document.getElementById('loginPhone').value;
        const pass = document.getElementById('loginPassword').value;
        const btn = document.getElementById('loginSubmitBtn');
        const errEl = document.getElementById('loginErrorMsg');

        try {
          btn.disabled = true;
          btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> جاري التحقق...';
          errEl.style.display = 'none';

          await this.auth.login(phone, pass);
          this.checkAuthRoute();
        } catch (err) {
          errEl.textContent = err.message;
          errEl.style.display = 'block';
        } finally {
          btn.disabled = false;
          btn.innerHTML = 'تسجيل الدخول <i class="fa-solid fa-arrow-left"></i>';
        }
      });
    }

    // إظهار/إخفاء كلمة المرور
    const togglePassBtn = document.getElementById('togglePasswordBtn');
    if (togglePassBtn) {
      togglePassBtn.addEventListener('click', () => {
        const passInput = document.getElementById('loginPassword');
        const isPass = passInput.type === 'password';
        passInput.type = isPass ? 'text' : 'password';
        togglePassBtn.innerHTML = isPass
          ? '<i class="fa-solid fa-eye-slash"></i>'
          : '<i class="fa-solid fa-eye"></i>';
      });
    }

    // تسجيل الخروج
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        const ok = await window.showAppConfirm('هل أنت متأكد من رغبتك في تسجيل الخروج من لوحة التحكم؟', 'تسجيل الخروج');
        if (ok) {
          this.auth.logout();
          this.checkAuthRoute();
        }
      });
    }

    // البحث العام Global Search
    const searchInput = document.getElementById('globalSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        const term = e.target.value.trim().toLowerCase();
        if (term.length >= 2) {
          this.performGlobalSearch(term);
        }
      });
    }

    // القائمة الجانبية للشاشات الصغيرة
    const mobileToggle = document.getElementById('sidebarToggleBtn');
    const sidebar = document.getElementById('mainSidebar');
    if (mobileToggle && sidebar) {
      mobileToggle.addEventListener('click', () => {
        sidebar.classList.toggle('mobile-open');
      });
    }
  }

  navigate(viewId) {
    this.currentView = viewId;

    // تحديث الرابط النشط في القائمة الجانبية
    document.querySelectorAll('.nav-item').forEach((item) => {
      item.classList.toggle('active', item.dataset.view === viewId);
    });

    const pageContent = document.getElementById('pageContentContainer');
    if (!pageContent) return;

    // إغلاق الشريط الجانبي في الموبايل عند التنقل
    const sidebar = document.getElementById('mainSidebar');
    if (sidebar) sidebar.classList.remove('mobile-open');

    // عرض الواجهة المطلوبة
    switch (viewId) {
      case 'dashboard':
        pageContent.innerHTML = this.renderDashboardView();
        this.initDashboardCharts();
        break;
      case 'customers':
      case 'customer-balances':
        pageContent.innerHTML = this.renderCustomersView();
        break;
      case 'private-balance':
        pageContent.innerHTML = this.renderPrivateBalanceView();
        break;
      case 'banks':
        pageContent.innerHTML = this.renderBanksView();
        break;
      case 'cash':
        pageContent.innerHTML = this.renderCashView();
        break;
      case 'provider':
        pageContent.innerHTML = this.renderProviderView();
        break;
      case 'debts':
        pageContent.innerHTML = this.renderDebtsView();
        break;
      case 'transactions':
        this.navigate('customers');
        return;
      case 'reports':
        pageContent.innerHTML = this.renderReportsView();
        break;
      case 'alerts':
        pageContent.innerHTML = this.renderAlertsView();
        break;
      case 'audit-logs':
        pageContent.innerHTML = this.renderAuditLogsView();
        break;
      case 'settlements':
        pageContent.innerHTML = this.renderSettlementsView();
        break;
      case 'settings':
        pageContent.innerHTML = this.renderSettingsView();
        break;
      case 'notifications':
        this.renderNotificationsView();
        break;
      default:
        pageContent.innerHTML = this.renderDashboardView();
        this.initDashboardCharts();
    }
  }

  renderCurrentView() {
    this.navigate(this.currentView || 'dashboard');
  }

  // شريط ملاحظة: المحاسبة مطابقة - وإظهار الفارق إذا كان رصيد العملاء يفوق الأرصدة أو إذا كانت الأرصدة تفوق رصيد العملاء
  renderReconciliationNotice(summary) {
    const customersTotal = Number(summary.customersTotal) || 0;
    const totalGeneral = Number(summary.totalGeneral) || 0;
    const diff = customersTotal - totalGeneral;

    // 1. إذا كان رصيد العملاء يفوق الأرصدة العامة (عجز / تنبيه باللون الأحمر)
    if (diff > 0.01) {
      return `
        <div class="accounting-notice-banner warning">
          <div class="notice-main-content">
            <div class="notice-icon-box warning-icon">
              <i class="fa-solid fa-triangle-exclamation"></i>
            </div>
            <div>
              <div class="notice-title warning-title">
                تنبيه: رصيد العملاء يفوق الأرصدة العامة
              </div>
              <div class="notice-desc">
                مبلغ رصيد العملاء (<strong style="color:var(--text-main);">${customersTotal.toLocaleString()} ريال</strong>) يتجاوز الأرصدة العامة المتوفرة (<strong style="color:var(--text-main);">${totalGeneral.toLocaleString()} ريال</strong>).
              </div>
            </div>
          </div>
          <div class="notice-diff-box">
            <span class="diff-label">فارق العجز:</span>
            <strong class="diff-amount">-${diff.toLocaleString()} ريال</strong>
          </div>
        </div>
      `;
    }

    // 2. إذا كانت الأرصدة العامة تفوق رصيد العملاء (فائض إيجابي ومطابقة ممتازة باللون الأخضر)
    if (diff < -0.01) {
      const surplus = totalGeneral - customersTotal;
      return `
        <div class="accounting-notice-banner surplus">
          <div class="notice-main-content">
            <div class="notice-icon-box surplus-icon">
              <i class="fa-solid fa-circle-check"></i>
            </div>
            <div>
              <div class="notice-title surplus-title">
                المحاسبة مطابقة: الأرصدة العامة تفوق رصيد العملاء
              </div>
              <div class="notice-desc">
                الأرصدة العامة المتوفرة (<strong style="color:var(--text-main);">${totalGeneral.toLocaleString()} ريال</strong>) تغطي التزامات العملاء (<strong style="color:var(--text-main);">${customersTotal.toLocaleString()} ريال</strong>) وتزيد عنها بفائض مالي.
              </div>
            </div>
          </div>
          <div class="surplus-diff-box">
            <span class="surplus-diff-label">فائض الأرصدة:</span>
            <strong class="surplus-diff-amount">+${surplus.toLocaleString()} ريال</strong>
          </div>
        </div>
      `;
    }

    // 3. مطابقة تامة 100% (الأرصدة = رصيد العملاء بالضبط)
    return `
      <div class="accounting-notice-banner matched">
        <div class="notice-main-content">
          <div class="notice-icon-box matched-icon">
            <i class="fa-solid fa-shield-check"></i>
          </div>
          <div>
            <div class="notice-title matched-title">
              المحاسبة مطابقة 100%
            </div>
            <div class="notice-desc">
              الأرصدة العامة المتوفرة متطابقة بالكامل مع إجمالي التزامات أرصدة العملاء (${customersTotal.toLocaleString()} ريال).
            </div>
          </div>
        </div>
        <div class="notice-badge">
          <i class="fa-solid fa-check-double"></i> متطابقة تماماً (الفارق: 0 ريال)
        </div>
      </div>
    `;
  }

  // ========================================================
  // 1. الصفحة الرئيسية Dashboard
  // ========================================================
  renderDashboardView() {
    const summary = this.engine.getGeneralBalancesSummary();
    const audit = this.engine.getCustomersBalanceAudit();
    const state = this.engine.getState();
    const config = this.provider.getConfig();
    const recentTrx = (state.transactions || []).slice(0, 7);

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>لوحة الإدارة والتحكم المالي</h1>
        </div>
      </div>

      <!-- شريط ملاحظة: المحاسبة مطابقة (أخضر) / تنبيه بالفارق إذا فاق رصيد العملاء الأرصدة -->
      ${this.renderReconciliationNotice(summary)}

      <!-- 1. البطاقتان الرئيسيتان الكبيرتان في الأعلى (الأهم والأكبر) -->
      <div class="dashboard-hero-cards">
        <!-- بطاقة 1: رصيد العملاء -->
        <div class="hero-finance-card">
          <div class="card-header">
            <span>رصيد العملاء</span>
            <div class="card-icon-wrap customers-icon"><i class="fa-solid fa-users"></i></div>
          </div>
          <div class="card-body">
            <div class="card-value customers-val">
              ${summary.customersTotal.toLocaleString()} <span class="currency">ريال</span>
            </div>
          </div>
        </div>

        <!-- بطاقة 2: إجمالي الأرصدة (الأرصدة العامة: كاش + بنوك + مزود) -->
        <div class="hero-finance-card total-general-card">
          <div class="card-header">
            <span>إجمالي الأرصدة</span>
            <div class="card-icon-wrap total-icon"><i class="fa-solid fa-scale-balanced"></i></div>
          </div>
          <div class="card-body">
            <div class="card-value total-val">
              ${summary.totalGeneral.toLocaleString()} <span class="currency">ريال</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 2. البطاقات الثلاث الأصغر في الأسفل -->
      <div class="dashboard-sub-cards">
        <!-- بطاقة 1: رصيد المزود -->
        <div class="sub-finance-card provider-card" style="cursor:pointer;" onclick="app.refreshProviderBalance()" title="انقر للتحديث المباشر من مزود الخدمات Star Mobile">
          <div class="card-header" style="display:flex; justify-content:space-between; align-items:center;">
            <div style="display:flex; align-items:center; gap:8px;">
              <span>رصيد المزود</span>
              <span class="box-action-link" style="font-size:11px; color:var(--primary);"><i class="fa-solid fa-arrows-rotate"></i> فحص حي</span>
            </div>
            <div class="card-icon-wrap provider-icon"><i class="fa-solid fa-tower-broadcast"></i></div>
          </div>
          <div class="card-body">
            <div class="card-value provider-val" id="dashboardProviderBalance">
              ${summary.provider.toLocaleString()} <span class="currency">ريال</span>
            </div>
          </div>
        </div>

        <!-- بطاقة 2: رصيد الكاش -->
        <div class="sub-finance-card cash-card">
          <div class="card-header">
            <span>رصيد الكاش</span>
            <div class="card-icon-wrap cash-icon"><i class="fa-solid fa-money-bill-wave"></i></div>
          </div>
          <div class="card-body">
            <div class="card-value cash-val">
              ${summary.cash.toLocaleString()} <span class="currency">ريال</span>
            </div>
          </div>
        </div>

        <!-- بطاقة 3: رصيد الحسابات (مع زر القائمة المنسدلة لإظهار كل حساب ورصيده) -->
        <div class="sub-finance-card banks-card" style="cursor:pointer;" onclick="app.toggleDashboardBankDropdown(event)">
          <div class="card-header">
            <span>رصيد الحسابات</span>
            <div class="card-icon-wrap banks-icon"><i class="fa-solid fa-building-columns"></i></div>
          </div>
          <div class="card-body">
            <div class="card-value banks-val">
              ${summary.banks.toLocaleString()} <span class="currency">ريال</span>
            </div>
            <button type="button" class="bank-dropdown-toggle-btn" id="bankDropdownToggleBtn">
              <span>قائمة الحسابات</span>
              <i class="fa-solid fa-chevron-down" id="bankDropdownChevron"></i>
            </button>
            <div class="dashboard-bank-dropdown" id="dashboardBankDropdown" style="display:none;" onclick="event.stopPropagation();">
              ${(state.accounts.bankAccounts || []).map(b => `
                <div class="bank-mini-row">
                  <span>${b.bankName}</span>
                  <strong>${Number(b.balance).toLocaleString()} ريال</strong>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      </div>

      <!-- قسم الرسم البياني للحركات المالية وتوزيع السيولة -->
      <div class="content-box" style="margin-bottom: 20px;">
        <div class="box-title-row">
          <h3><i class="fa-solid fa-chart-line" style="color:var(--primary); margin-left:8px;"></i> نظرة عامة على التدفقات المالية وتوزيع السيولة</h3>
        </div>
        <div style="height: 280px; position: relative;">
          <canvas id="financeOverviewChart"></canvas>
        </div>
      </div>

      <!-- جدول آخر العمليات المالية -->
      <div class="content-box">
        <div class="box-title-row">
          <h3><i class="fa-solid fa-receipt" style="color:var(--primary); margin-left:8px;"></i> آخر العمليات المالية المسجلة</h3>
          <a class="box-action-link" onclick="app.navigate('transactions')">عرض سجل كل العمليات <i class="fa-solid fa-arrow-left"></i></a>
        </div>
        <div class="table-responsive">
          <table class="finance-table">
            <thead>
              <tr>
                <th>رقم العملية</th>
                <th>نوع الحركة</th>
                <th>التاريخ</th>
                <th>المبلغ</th>
                <th>المصدر</th>
                <th>الوجهة</th>
                <th>المنفذ</th>
                <th>الإجراء</th>
              </tr>
            </thead>
            <tbody>
              ${recentTrx.map(t => `
                <tr>
                  <td><strong style="color:var(--primary);">${t.trxId}</strong></td>
                  <td><span class="trx-badge ${t.type.includes('recharge') ? 'recharge' : t.type.includes('debt') ? 'debt' : 'deposit'}">${t.typeName}</span></td>
                  <td style="font-size:12px; color:var(--text-muted);">${t.date}</td>
                  <td class="trx-amount-cell ${t.amount >= 0 ? 'positive' : 'negative'}">${Number(t.amount).toLocaleString()} ريال</td>
                  <td>${t.sourceName}</td>
                  <td><strong>${t.destinationName}</strong></td>
                  <td style="font-size:12px;">${t.executor}</td>
                  <td>
                    <button class="btn-bank-action" style="padding:4px 8px;" onclick="app.showTransactionReceipt('${t.trxId}')">
                      <i class="fa-solid fa-eye"></i> التفاصيل
                    </button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  initDashboardCharts() {
    const ctx = document.getElementById('financeOverviewChart');
    if (!ctx) return;

    if (this.chartInstance) {
      this.chartInstance.destroy();
    }

    const summary = this.engine.getGeneralBalancesSummary();
    const isDark = document.body.classList.contains('dark-mode');

    this.chartInstance = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: [
          'أرصدة العملاء',
          'رصيد المزود',
          'الكاش',
          'الحسابات البنكية',
          'إجمالي الديون'
        ],
        datasets: [
          {
            label: 'المبلغ (ريال يمني)',
            data: [
              summary.customersTotal,
              summary.provider,
              summary.cash,
              summary.banks,
              summary.totalDebts
            ],
            backgroundColor: [
              '#B20443', // أرصدة العملاء
              '#0284C7', // المزود
              '#10B981', // الكاش
              '#8B5CF6', // البنوك
              '#F59E0B'  // الديون
            ],
            borderRadius: 8,
            borderSkipped: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            rtl: true,
            callbacks: {
              label: (item) => `${item.raw.toLocaleString()} ريال يمني`
            }
          }
        },
        scales: {
          x: {
            ticks: {
              color: isDark ? '#CBD5E1' : '#475569',
              font: { family: 'Almarai', size: 12, weight: '700' }
            },
            grid: { display: false }
          },
          y: {
            beginAtZero: true,
            ticks: {
              color: isDark ? '#94A3B8' : '#64748B',
              font: { family: 'Almarai', size: 11 },
              callback: (val) => `${(val / 1000).toLocaleString('en-US')} ألف`
            },
            grid: {
              color: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(0, 0, 0, 0.05)'
            }
          }
        }
      }
    });
  }

  // ========================================================
  // 2. صفحة العملاء وتفاصيل كشف الحساب
  // ========================================================
  renderCustomersView() {
    const state = this.engine.getState();
    const customers = state.customers || [];
    const audit = this.engine.getCustomersBalanceAudit();

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>حسابات وأرصدة العملاء</h1>
        </div>
      </div>

      <!-- شريط المطابقة السريع -->
      <div class="audit-reconciliation-banner ${audit.isMatched ? '' : 'discrepancy'}" style="margin-bottom:18px;">
        <div class="reconcile-info">
          <div class="reconcile-icon"><i class="fa-solid fa-users"></i></div>
          <div class="reconcile-text">
            <h4>إجمالي أرصدة العملاء: ${audit.calculatedSum.toLocaleString()} ريال</h4>
          </div>
        </div>
        <div>
          <span class="status-pill active">الحالة: متطابق ومحدث آلياً</span>
        </div>
      </div>

      <div class="content-box">
        <div class="box-title-row">
          <div style="position:relative; width: 320px;">
            <input type="text" id="customerSearchInput" placeholder="بحث بالاسم أو الهاتف أو الحساب..." 
              oninput="app.filterCustomersTable(this.value)"
              class="form-control" style="padding-right:38px; border-radius:20px; font-size:13px;" />
            <i class="fa-solid fa-magnifying-glass" style="position:absolute; right:14px; top:50%; transform:translateY(-50%); color:var(--text-muted);"></i>
          </div>
          <span style="font-size:13px; color:var(--text-muted);">${customers.length} عملاء مسجلين</span>
        </div>

        <div class="table-responsive">
          <table class="finance-table" id="customersMainTable">
            <thead>
              <tr>
                <th>العميل</th>
                <th>رقم الهاتف</th>
                <th>رقم الحساب</th>
                <th>الرصيد الحالي</th>
                <th>الدين الحالي</th>
                <th>إجمالي الإيداعات</th>
                <th>إجمالي العمليات</th>
                <th>آخر حركة</th>
                <th>الحالة</th>
                <th>إجراءات</th>
              </tr>
            </thead>
            <tbody>
              ${customers.map(c => `
                <tr id="cust-row-${c.id}" style="cursor:pointer;" onclick="app.showCustomerDetails('${c.id}')" title="اضغط لعرض كشف حساب وعمليات العميل مباشرة من فايربيس">
                  <td>
                    <div style="font-weight:800; color:var(--text-main);">${c.name}</div>
                  </td>
                  <td style="font-family:monospace; font-weight:700;">${c.phone}</td>
                  <td><span class="tag-pill">${c.accountNumber}</span></td>
                  <td class="trx-amount-cell positive">${Number(c.balance).toLocaleString()} ريال</td>
                  <td class="trx-amount-cell ${c.debt > 0 ? 'negative' : ''}">
                    ${c.debt > 0 ? `${Number(c.debt).toLocaleString()} ريال` : '<span style="color:var(--text-muted); font-size:12px;">لا يوجد دين</span>'}
                  </td>
                  <td>${Number(c.totalDeposits || 0).toLocaleString()} ريال</td>
                  <td><span class="tag-pill">${c.totalOperations || 0} عملية</span></td>
                  <td style="font-size:11.5px; color:var(--text-muted);">${c.lastOperationAt || '—'}</td>
                  <td><span class="status-pill ${c.status === 'active' ? 'active' : 'pending'}">${c.status === 'active' ? 'نشط' : 'معلق'}</span></td>
                  <td onclick="event.stopPropagation();">
                    <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                      <button class="btn-bank-action" onclick="event.stopPropagation(); app.showCustomerDetails('${c.id}')" title="كشف الحساب والعمليات">
                        <i class="fa-solid fa-file-invoice"></i> كشف
                      </button>
                      <button class="btn-bank-action" style="color:var(--primary);" onclick="event.stopPropagation(); app.openRechargeForCustomer('${c.id}')" title="شحن رصيد العميل">
                        <i class="fa-solid fa-bolt"></i> شحن
                      </button>
                      <button class="btn-bank-action" style="color:#d97706; border-color:rgba(217,119,6,0.35); background:rgba(217,119,6,0.08);" onclick="event.stopPropagation(); app.openWithdrawForCustomer('${c.id}')" title="سحب من رصيد العميل">
                        <i class="fa-solid fa-hand-holding-dollar"></i> سحب
                      </button>
                      <button class="btn-bank-action" style="color:#ef4444; border-color:rgba(239,68,68,0.35); background:rgba(239,68,68,0.08);" onclick="event.stopPropagation(); app.deleteCustomerConfirm('${c.id}')" title="حذف العميل وعملياته نهائياً من قاعدة البيانات">
                        <i class="fa-solid fa-trash-can"></i> حذف
                      </button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  filterCustomersTable(term) {
    const clean = term.toLowerCase().trim();
    const rows = document.querySelectorAll('#customersMainTable tbody tr');
    rows.forEach(r => {
      const text = r.innerText.toLowerCase();
      r.style.display = text.includes(clean) ? '' : 'none';
    });
  }

  async showCustomerDetails(customerId) {
    const state = this.engine.getState();
    let customer = (state.customers || []).find(c => String(c.id) === String(customerId) || String(c.uid) === String(customerId));
    const targetUid = customer?.uid || customer?.id || customerId;
    const initialName = customer?.name || 'العميل';

    // 1. فتح النافذة فوراً وعرض مؤشر التحميل الحي
    document.getElementById('customerDetailModalBody').innerHTML = `
      <div style="text-align:center; padding:48px 20px;">
        <i class="fa-solid fa-circle-notch fa-spin" style="font-size:36px; color:var(--primary); margin-bottom:16px;"></i>
        <div style="font-size:16px; font-weight:800; color:var(--text-main);">جاري جلب كشف الحساب والعمليات لـ (${initialName})</div>
        <div style="font-size:12px; color:var(--text-muted); margin-top:8px;">
          <span style="display:inline-block; width:8px; height:8px; background:#10b981; border-radius:50%; margin-left:6px;"></span>
         جاري التحميل
        </div>
      </div>
    `;
    this.openModal('customerDetailModal');

    // 2. الجلب المباشر من فايربيس بدون كاش
    let liveResult = { customer: customer, transactions: [] };
    try {
      liveResult = await this.firebase.fetchCustomerTransactionsDirect(targetUid, customer?.accountNumber);
    } catch (e) {
      console.error('Error in showCustomerDetails live fetch:', e);
    }

    if (liveResult.customer) {
      customer = liveResult.customer;
      // تحديث رصيد العميل المحلي ليتطابق مع القيمة الحية من فايربيس
      const cIndex = (state.customers || []).findIndex(c => String(c.id) === String(customerId) || String(c.uid) === String(customerId));
      if (cIndex !== -1) {
        state.customers[cIndex].balance = customer.balance;
        state.customers[cIndex].debt = customer.debt;
        if (liveResult.transactions) {
          state.customers[cIndex].totalOperations = liveResult.transactions.length;
        }
        this.engine.saveState(state);
      }
    }

    if (!customer) {
      document.getElementById('customerDetailModalBody').innerHTML = `
        <div style="text-align:center; padding:35px 20px; color:var(--danger-text);">
          <i class="fa-solid fa-triangle-exclamation" style="font-size:34px; margin-bottom:12px;"></i>
          <div style="font-weight:700;">تعذر العثور على بيانات هذا العميل في فايربيس.</div>
        </div>
      `;
      return;
    }

    const ops = liveResult.transactions || [];
    const totalOps = ops.length;
    const totalDeposits = ops.filter(o => o.direction === 'credit' || o.type === 'customer_deposit').reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
    const totalWithdrawals = ops.filter(o => o.direction === 'debit' || o.type === 'customer_withdraw').reduce((sum, o) => sum + (Number(o.amount) || 0), 0);

    const modalContent = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:18px; padding-bottom:14px; border-bottom:1px solid var(--border-light); flex-wrap:wrap; gap:12px;">
        <div>
          <div style="display:flex; align-items:center; gap:8px;">
            <h2 style="font-size:18px; font-weight:800; color:var(--text-main); margin:0;">${customer.name}</h2>
            <span style="display:inline-flex; align-items:center; gap:4px; font-size:11px; padding:2px 8px; border-radius:12px; background:rgba(16,185,129,0.12); color:#059669; font-weight:700;">
              <span style="width:6px; height:6px; background:#10b981; border-radius:50%;"></span> مباشر من فايربيس
            </span>
          </div>
          <span style="font-size:12px; color:var(--text-muted); margin-top:4px; display:inline-block;">رقم الجوال: <strong>${customer.phone || '—'}</strong> | حساب رقم: <strong>${customer.accountNumber || '—'}</strong></span>
        </div>
        <div style="text-align:left;">
          <div style="font-size:11px; color:var(--text-muted);">الرصيد المباشر الحالي</div>
          <div style="font-size:22px; font-weight:900; color:var(--primary);">${Number(customer.balance || 0).toLocaleString()} ريال</div>
          ${customer.debt > 0 ? `<div style="font-size:12px; color:var(--danger-text); font-weight:700;">الدين المستحق: ${Number(customer.debt).toLocaleString()} ريال</div>` : ''}
        </div>
      </div>

      <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap:12px; margin-bottom:20px;">
        <div style="background:var(--bg-subtle); padding:12px; border-radius:var(--radius-sm); text-align:center;">
          <span style="font-size:11px; color:var(--text-muted);">إجمالي الحركات</span>
          <div style="font-size:15px; font-weight:800; color:var(--text-main);">${totalOps} حركة</div>
        </div>
        <div style="background:var(--bg-subtle); padding:12px; border-radius:var(--radius-sm); text-align:center;">
          <span style="font-size:11px; color:var(--text-muted);">إجمالي الإيداعات</span>
          <div style="font-size:15px; font-weight:800; color:var(--success-text);">${totalDeposits.toLocaleString()} ريال</div>
        </div>
        <div style="background:var(--bg-subtle); padding:12px; border-radius:var(--radius-sm); text-align:center;">
          <span style="font-size:11px; color:var(--text-muted);">إجمالي السحوبات</span>
          <div style="font-size:15px; font-weight:800; color:var(--danger-text);">${totalWithdrawals.toLocaleString()} ريال</div>
        </div>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; flex-wrap:wrap; gap:8px;">
        <h3 style="font-size:14px; font-weight:800; margin:0;">
          سجل كشف الحساب المباشر (${ops.length})
        </h3>
        <div style="display:flex; gap:8px;">
          <button class="btn-bank-action" style="color:var(--text-muted);" onclick="app.showCustomerDetails('${customer.id || targetUid}')" title="تحديث العمليات فورياً من فايربيس">
            <i class="fa-solid fa-rotate"></i> تحديث فوري
          </button>
          <button class="btn-bank-action" style="color:var(--primary);" onclick="app.closeModal('customerDetailModal'); app.openRechargeForCustomer('${customer.id || targetUid}')">
            <i class="fa-solid fa-bolt"></i> شحن رصيد
          </button>
          <button class="btn-bank-action" style="color:#d97706;" onclick="app.closeModal('customerDetailModal'); app.openWithdrawForCustomer('${customer.id || targetUid}')">
            <i class="fa-solid fa-hand-holding-dollar"></i> سحب رصيد
          </button>
        </div>
      </div>

      <div class="table-responsive" style="max-height:340px; overflow-y:auto; border:1px solid var(--border-light); border-radius:var(--radius-sm);">
        <table class="finance-table" style="margin:0; font-size:12.5px;">
          <thead style="position:sticky; top:0; background:var(--bg-card); z-index:2;">
            <tr>
              <th>التاريخ والوقت</th>
              <th>نوع العملية</th>
              <th>المبلغ</th>
              <th>الرصيد قبل</th>
              <th>الرصيد بعد</th>
              <th>البيان / الوجهة</th>
              <th>رقم الإيصال / المرجع</th>
            </tr>
          </thead>
          <tbody>
            ${ops.length === 0 ? '<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:28px;">لا توجد أي حركات مسجلة لهذا العميل</td></tr>' : ''}
            ${ops.map(op => {
              const isNegative = op.direction === 'debit' || op.type === 'customer_withdraw';
              return `
                <tr>
                  <td style="font-size:11px; white-space:nowrap;">${op.date || '—'}</td>
                  <td>
                    <span class="trx-badge ${isNegative ? 'service' : 'recharge'}">
                      ${op.typeName}
                    </span>
                  </td>
                  <td class="trx-amount-cell ${isNegative ? 'negative' : 'positive'}" style="font-weight:800;">
                    ${isNegative ? '-' : '+'}${Number(op.amount).toLocaleString()} ريال
                  </td>
                  <td style="font-size:11.5px;">${Number(op.sourceBalanceBefore || 0).toLocaleString()}</td>
                  <td style="font-size:11.5px; font-weight:700;">${Number(op.sourceBalanceAfter || 0).toLocaleString()}</td>
                  <td style="font-size:11.5px;">${op.destinationName || op.notes || '—'}</td>
                  <td style="font-family:monospace; font-size:11px; color:var(--text-muted);">${op.receiptNumber || op.trxId || '—'}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;

    document.getElementById('customerDetailModalBody').innerHTML = modalContent;
  }

  // فتح نافذة سحب رصيد لعميل معين
  openWithdrawForCustomer(customerId) {
    const state = this.engine.getState();
    const customer = (state.customers || []).find(c => String(c.id) === String(customerId) || String(c.uid) === String(customerId));
    if (!customer) {
      alert('العميل غير موجود!');
      return;
    }

    const idInput = document.getElementById('withdrawCustomerIdHidden');
    const nameDisplay = document.getElementById('withdrawCustomerNameDisplay');
    const balanceDisplay = document.getElementById('withdrawCustomerBalanceDisplay');
    const amountInput = document.getElementById('withdrawAmount');
    const notesInput = document.getElementById('withdrawNotes');

    if (idInput) idInput.value = customer.id || customer.uid;
    if (nameDisplay) nameDisplay.textContent = `${customer.name} (حساب: ${customer.accountNumber || '—'} | هاتف: ${customer.phone || '—'})`;
    if (balanceDisplay) balanceDisplay.textContent = `${Number(customer.balance || 0).toLocaleString()} ريال`;
    if (amountInput) {
      amountInput.value = '';
      amountInput.max = customer.balance || 0;
    }
    if (notesInput) notesInput.value = '';

    // تصفير الخيارات وتحديد الكاش افتراضياً
    const cashRadio = document.querySelector('input[name="withdrawDest"][value="cash"]');
    if (cashRadio) cashRadio.checked = true;
    if (typeof toggleWithdrawBankSelect === 'function') toggleWithdrawBankSelect('cash');

    this.openModal('withdrawModal');
  }

  // فتح نافذة شحن رصيد لعميل معين
  openRechargeForCustomer(customerId) {
    if (typeof populateModalSelects === 'function') populateModalSelects();
    const select = document.getElementById('rechargeCustomerSelect');
    if (select) {
      select.value = customerId;
    }
    const amtInput = document.getElementById('rechargeAmount');
    if (amtInput) amtInput.value = '';
    const notesInput = document.getElementById('rechargeNotes');
    if (notesInput) notesInput.value = '';

    this.openModal('rechargeModal');
  }

  // حذف عميل بالكامل مع كافة عملياته مباشرة من فايربيس
  async deleteCustomerConfirm(customerId) {
    const state = this.engine.getState();
    const customer = (state.customers || []).find(c => String(c.id) === String(customerId) || String(c.uid) === String(customerId));
    if (!customer) {
      alert('العميل غير موجود!');
      return;
    }

    const confirmMsg = `هل أنت متأكد من حذف العميل "${customer.name}" نهائياً؟\n\nرقم الحساب: ${customer.accountNumber || '—'}\nالرصيد الحالي: ${Number(customer.balance || 0).toLocaleString()} ريال\n\nسيتم حذفه وحذف كافة وثائق عملياته نهائياً ومباشرة من قاعدة بيانات فايربيس ومن لوحة التحكم. لا يمكن التراجع عن هذا الإجراء!`;
    
    const ok = await window.showAppConfirm(confirmMsg, 'حذف العميل نهائياً', 'danger');
    if (!ok) return;

    try {
      const res = await this.firebase.deleteCustomerCompletely(customer.id || customer.uid);
      window.showToast(`تم حذف العميل "${res.deletedCustomer || customer.name}" وكافة عملياته بنجاح ومباشرة من قاعدة بيانات فايربيس!`, 'success');
      this.navigate(this.currentView);
    } catch (err) {
      window.showToast(`حدث خطأ أثناء محاولة الحذف من فايربيس: ${err.message}`, 'error');
    }
  }

  // ========================================================
  // 2.5 الرصيد الخاص بالمالك (Private Balance)
  // ========================================================
  renderPrivateBalanceView() {
    const state = this.engine.getState();
    const privateBalance = Number(state.accounts.ownerPrivateBalance) || 0;
    const privateTrx = (state.transactions || []).filter(
      (t) =>
        t.source === 'owner_private' ||
        t.destination === 'owner_private' ||
        t.targetFund === 'private' ||
        t.type === 'owner_deposit' ||
        t.type === 'owner_withdraw' ||
        (t.typeName && t.typeName.includes('خاص'))
    );

    const totalDepositsSum = privateTrx
      .filter(t => t.type === 'owner_deposit' || t.destination === 'owner_private' || (t.typeName && t.typeName.includes('تغذية')))
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>الرصيد الخاص بمالك النظام</h1>
          <span style="font-size:12.5px; color:var(--text-muted);">حساب مستقل ومعتزل (771042329) - مربوط مباشرة بقاعدة البيانات</span>
        </div>
        <div class="page-actions-group">
          <button class="btn-primary-action" style="background:#059669;" onclick="app.openModal('ownerPrivateDepositModal')">
            <i class="fa-solid fa-wallet"></i> تغذية الرصيد الخاص
          </button>
        </div>
      </div>

      <div class="finance-cards-grid" style="grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));">
        <div class="finance-card">
          <div class="card-header">
            <span>الرصيد الخاص الصافي</span>
            <div class="card-icon-wrap" style="background:rgba(5,150,105,0.1); color:#059669;"><i class="fa-solid fa-wallet"></i></div>
          </div>
          <div class="card-body">
            <div class="card-value" style="color:#059669;">${privateBalance.toLocaleString()} <span class="currency">ريال يمني</span></div>
          </div>
        </div>

        <div class="finance-card">
          <div class="card-header">
            <span>إجمالي التغذيات المودعة</span>
            <div class="card-icon-wrap"><i class="fa-solid fa-circle-arrow-down"></i></div>
          </div>
          <div class="card-body">
            <div class="card-value" style="font-size:24px;">
              ${totalDepositsSum.toLocaleString()} <span class="currency">ريال</span>
            </div>
          </div>
        </div>
      </div>

      <div class="content-box">
        <div class="box-title-row">
          <h3>سجل الحركات المرتبطة بالرصيد الخاص</h3>
          <span style="font-size:12px; color:var(--text-muted); font-weight:700;">${privateTrx.length} حركة مسجلة</span>
        </div>
        <div class="table-responsive">
          <table class="finance-table">
            <thead>
              <tr>
                <th>رقم العملية</th>
                <th>نوع الحركة</th>
                <th>التاريخ</th>
                <th>المبلغ</th>
                <th>المصدر</th>
                <th>الوجهة</th>
                <th>البيان والتفاصيل</th>
                <th>المنفذ</th>
              </tr>
            </thead>
            <tbody>
              ${privateTrx.length === 0 ? '<tr><td colspan="8" style="text-align:center; color:var(--text-muted); padding:26px;">لا توجد حركات مسجلة للرصيد الخاص</td></tr>' : ''}
              ${privateTrx.map(t => {
                const isDeposit = t.type === 'owner_deposit' || t.destination === 'owner_private' || (t.typeName && t.typeName.includes('تغذية')) || !String(t.type).includes('withdraw');
                return `
                <tr>
                  <td><strong>${t.trxId || t.id}</strong></td>
                  <td><span class="trx-badge ${isDeposit ? 'deposit' : 'danger'}">${t.typeName || 'تغذية رصيد خاص'}</span></td>
                  <td style="font-size:12px; color:var(--text-muted);">${t.date || '-'}</td>
                  <td class="trx-amount-cell ${isDeposit ? 'positive' : 'negative'}" style="color:${isDeposit ? 'var(--success-text, #10b981)' : 'var(--danger-text, #ef4444)'}; font-weight:700; direction:ltr; text-align:right;">
                    ${isDeposit ? '+' : '-'}${Number(t.amount).toLocaleString()} ريال
                  </td>
                  <td>${t.sourceName || 'تمويل شخصي خارجي'}</td>
                  <td><strong>${t.destinationName || 'الرصيد الخاص بمالك النظام'}</strong></td>
                  <td>
                    ${t.description || t.notes || '-'}
                    ${t.receiptNumber ? `<span style="display:block; font-size:11px; color:var(--text-muted);">رقم الإيصال: ${t.receiptNumber}</span>` : ''}
                  </td>
                  <td style="font-size:12px;">${t.executor || 'المدير العام'}</td>
                </tr>
              `;}).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ========================================================
  // 3. الحسابات البنكية
  // ========================================================
  // 3. الحسابات البنكية
  // ========================================================
  renderBanksView() {
    const state = this.engine.getState();
    const banks = state.accounts.bankAccounts || [];
    const totalBanksBalance = banks.reduce((sum, b) => sum + (Number(b.balance) || 0), 0);

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>الحسابات البنكية</h1>
          <span style="font-size:12px; color:var(--text-muted);">مربوطة مباشرة ومزامنة بقاعدة بيانات فايربيس</span>
        </div>
        <div class="page-actions-group">
          <button class="btn-primary-action" onclick="app.openModal('addBankModal')">
            <i class="fa-solid fa-plus"></i> إضافة حساب بنكي
          </button>
        </div>
      </div>

      <div class="finance-card" style="margin-bottom:20px; border-top-color:var(--color-banks);">
        <div class="card-header">
          <span>إجمالي السيولة في الحسابات البنكية</span>
          <i class="fa-solid fa-building-columns" style="color:var(--color-banks);"></i>
        </div>
        <div class="card-value" style="color:var(--color-banks);">${totalBanksBalance.toLocaleString()} <span class="currency">ريال يمني</span></div>
      </div>

      ${banks.length === 0 ? `
        <div style="background:var(--card-bg, #fff); border-radius:12px; padding:45px 20px; text-align:center; border:1px dashed var(--border-color, #e2e8f0); margin-top:20px;">
          <div style="font-size:48px; color:var(--color-banks, #0284c7); margin-bottom:12px;">
            <i class="fa-solid fa-landmark"></i>
          </div>
          <h3 style="font-size:18px; font-weight:700; color:var(--text-main, #1e293b); margin-bottom:8px;">لا توجد حسابات بنكية مضافة</h3>
          <p style="font-size:13px; color:var(--text-muted, #64748b); margin-bottom:20px;">
            تم مسح الحسابات الوهمية. يمكنك الآن إضافة حسابات بنكية حقيقية لتُحفظ مباشرة في قاعدة البيانات.
          </p>
          <button class="btn-primary-action" onclick="app.openModal('addBankModal')" style="margin:0 auto;">
            <i class="fa-solid fa-plus"></i> إضافة حساب بنكي جديد
          </button>
        </div>
      ` : `
        <div class="banks-cards-grid">
          ${banks.map(b => `
            <div class="bank-account-card">
              <div class="bank-card-top">
                <div class="bank-logo-badge"><i class="fa-solid fa-landmark"></i></div>
                <div class="bank-card-details">
                  <h4>${b.bankName}</h4>
                  <div style="font-size:12px; color:var(--text-dark, #0f172a); font-weight:700; margin:2px 0;">
                    <i class="fa-solid fa-user-check" style="font-size:11px; color:var(--primary, #B20443); margin-left:4px;"></i> 
                    : <span style="color:#0f172a;">${(b.accountHolder || b.accountName || 'غير محدد')}</span>
                  </div>
                  <div style="font-size:12px; font-weight:700; color:var(--primary, #B20443); margin:2px 0;">
                    <i class="fa-solid fa-hashtag" style="font-size:11px; margin-left:4px;"></i> 
                    : <span style="font-family:monospace; font-size:13px;">${b.accountNumber || 'غير محدد'}</span>
                  </div>
                  <span style="font-size:12px; color:var(--text-muted);">رصيد ابتدائي: ${Number(b.initialBalance || 0).toLocaleString()} ريال</span>
                </div>
                <div style="display:flex; gap:6px; margin-right:auto;">
                  <button onclick="app.openEditBankModal('${b.id}')" title="تعديل بيانات الحساب" style="background:rgba(2,132,199,0.08); border:1px solid rgba(2,132,199,0.2); color:#0284c7; width:32px; height:32px; border-radius:8px; cursor:pointer; display:flex; align-items:center; justify-content:center; transition:0.2s;" onmouseover="this.style.background='#0284c7';this.style.color='#fff';" onmouseout="this.style.background='rgba(2,132,199,0.08)';this.style.color='#0284c7';">
                    <i class="fa-solid fa-pen-to-square" style="font-size:12px;"></i>
                  </button>
                  <button onclick="app.deleteBank('${b.id}', '${b.bankName}')" title="حذف الحساب من قاعدة البيانات" style="background:rgba(239,68,68,0.08); border:1px solid rgba(239,68,68,0.2); color:#ef4444; width:32px; height:32px; border-radius:8px; cursor:pointer; display:flex; align-items:center; justify-content:center; transition:0.2s;" onmouseover="this.style.background='#ef4444';this.style.color='#fff';" onmouseout="this.style.background='rgba(239,68,68,0.08)';this.style.color='#ef4444';">
                    <i class="fa-solid fa-trash-can" style="font-size:12px;"></i>
                  </button>
                </div>
              </div>

              <div class="bank-balance-row">
                <span>الرصيد المتوفر</span>
                <strong style="color:var(--color-banks); font-size:18px;">${Number(b.balance || 0).toLocaleString()} ريال</strong>
              </div>

              <div class="bank-actions-row">
                <button class="btn-bank-action" onclick="app.openBankDepositModal('${b.id}')">
                  <i class="fa-solid fa-circle-arrow-down" style="color:var(--success-text);"></i> إيداع
                </button>
                <button class="btn-bank-action" onclick="app.openBankWithdrawModal('${b.id}')">
                  <i class="fa-solid fa-circle-arrow-up" style="color:var(--danger-text);"></i> سحب
                </button>
                <button class="btn-bank-action" onclick="app.filterTransactionsByBank('${b.id}')">
                  <i class="fa-solid fa-list-check"></i> كشف
                </button>
              </div>
            </div>
          `).join('')}
        </div>
      `}
    `;
  }

  // ========================================================
  // 4. محفظة الكاش
  // ========================================================
  renderCashView() {
    const state = this.engine.getState();
    const cashBalance = Number(state.accounts.cashBalance) || 0;
    const cashTrx = (state.transactions || []).filter(t => t.source === 'cash' || t.destination === 'cash');

    const totalCashIn = cashTrx
      .filter(t => t.destination === 'cash' || (t.type === 'customer_recharge' && t.source === 'cash'))
      .reduce((sum, t) => sum + Number(t.amount), 0);

    const totalCashOut = cashTrx
      .filter(t => t.source === 'cash' && t.type !== 'customer_recharge')
      .reduce((sum, t) => sum + Number(t.amount), 0);

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>خزينة الكاش</h1>
        </div>
      </div>

      <div class="finance-cards-grid">
        <div class="finance-card">
          <div class="card-header">
            <span>الرصيد الفعلي في الكاش</span>
            <div class="card-icon-wrap"><i class="fa-solid fa-sack-dollar"></i></div>
          </div>
          <div class="card-body">
            <div class="card-value" style="color:var(--success-text);">
              ${cashBalance.toLocaleString()} <span class="currency">ريال</span>
            </div>
          </div>
        </div>

        <div class="finance-card">
          <div class="card-header">
            <span>إجمالي المقبوضات</span>
            <i class="fa-solid fa-arrow-trend-up" style="color:var(--success-text);"></i>
          </div>
          <div class="card-body">
            <div class="card-value" style="color:var(--success-text); font-size:24px;">
              ${totalCashIn.toLocaleString()} <span class="currency">ريال</span>
            </div>
          </div>
        </div>

        <div class="finance-card">
          <div class="card-header">
            <span>إجمالي المصروفات</span>
            <i class="fa-solid fa-arrow-trend-down" style="color:var(--danger-text);"></i>
          </div>
          <div class="card-body">
            <div class="card-value" style="color:var(--danger-text); font-size:24px;">
              ${totalCashOut.toLocaleString()} <span class="currency">ريال</span>
            </div>
          </div>
        </div>
      </div>

      <div class="content-box">
        <div class="box-title-row">
          <h3>دفتر قيود الكاش</h3>
          <span style="font-size:12px; color:var(--text-muted);">${cashTrx.length} حركة كاش</span>
        </div>
        <div class="table-responsive">
          <table class="finance-table">
            <thead>
              <tr>
                <th>رقم العملية</th>
                <th>التاريخ</th>
                <th>نوع الحركة</th>
                <th>المبلغ</th>
                <th>البيان والتفاصيل</th>
                <th>الرصيد قبل</th>
                <th>الرصيد بعد</th>
                <th>المنفذ</th>
              </tr>
            </thead>
            <tbody>
              ${cashTrx.map(t => `
                <tr>
                  <td><strong>${t.trxId}</strong></td>
                  <td style="font-size:12px;">${t.date}</td>
                  <td><span class="trx-badge recharge">${t.typeName}</span></td>
                  <td class="trx-amount-cell positive">${Number(t.amount).toLocaleString()} ريال</td>
                  <td>${t.description}</td>
                  <td>${Number(t.sourceBalanceBefore || 0).toLocaleString()}</td>
                  <td><strong>${Number(t.sourceBalanceAfter || 0).toLocaleString()}</strong></td>
                  <td style="font-size:12px;">${t.executor}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ========================================================
  // 5. قسم المزود (Provider)
  // ========================================================
  renderProviderView() {
    const state = this.engine.getState();
    const config = this.provider.getConfig();
    const providerBalance = Number(state.accounts.providerBalance) || 0;
    const providerTrx = (state.transactions || []).filter(t => t.destination === 'provider');

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>مزود الخدمات (Star Mobile)</h1>
        </div>
        <div class="page-actions-group">
          <button class="btn-primary-action" onclick="app.refreshProviderBalance()">
            <i class="fa-solid fa-arrows-rotate"></i> تحديث الرصيد
          </button>
          <button class="btn-primary-action" style="background:var(--primary-deep);" onclick="app.openModal('providerDepositModal')">
            <i class="fa-solid fa-plus"></i> إيداع للمزود
          </button>
        </div>
      </div>

      <div class="finance-cards-grid">
        <div class="finance-card">
          <div class="card-header">
            <span>الرصيد الحالي لدى المزود</span>
            <div class="card-icon-wrap provider-icon"><i class="fa-solid fa-tower-broadcast"></i></div>
          </div>
          <div class="card-body">
            <div class="card-value" style="color:var(--color-provider);">${providerBalance.toLocaleString()} <span class="currency">ريال يمني</span></div>
          </div>
        </div>

        <div class="finance-card">
          <div class="card-header">
            <span>حالة واجهة البرمجة</span>
            <div class="card-icon-wrap"><i class="fa-solid fa-server"></i></div>
          </div>
          <div class="card-body">
            <div class="card-value" style="font-size:18px; color:${config.connectionStatus === 'error' ? 'var(--color-danger)' : 'var(--success-text)'};">
              ${config.connectionStatus === 'error' ? 'خطأ في الاتصال' : 'متصل ونشط'} ${config.lastPingMs ? `(${config.lastPingMs} ms)` : ''}
            </div>
            ${config.userName ? `<div style="font-size:12px; color:var(--text-muted); margin-top:4px;">${config.userName}</div>` : ''}
          </div>
        </div>

        <div class="finance-card">
          <div class="card-header">
            <span>آخر استعلام</span>
            <div class="card-icon-wrap"><i class="fa-solid fa-clock"></i></div>
          </div>
          <div class="card-body">
            <div class="card-value" style="font-size:18px;">
              ${config.lastBalanceSync ? new Date(config.lastBalanceSync).toLocaleTimeString('ar-YE') : this.formatTime()}
            </div>
          </div>
        </div>
      </div>

      <div class="content-box">
        <div class="box-title-row">
          <h3>سجل إيداعات وتغذية المزود</h3>
        </div>
        <div class="table-responsive">
          <table class="finance-table">
            <thead>
              <tr>
                <th>رقم العملية</th>
                <th>التاريخ</th>
                <th>المبلغ المودع</th>
                <th>الوجهة المحاسبية</th>
                <th>مصدر التمويل</th>
                <th>رقم الإيصال</th>
                <th>المنفذ</th>
              </tr>
            </thead>
            <tbody>
              ${providerTrx.map(t => `
                <tr>
                  <td><strong>${t.trxId}</strong></td>
                  <td style="font-size:12px;">${t.date}</td>
                  <td class="trx-amount-cell positive">+${Number(t.amount).toLocaleString()} ريال</td>
                  <td><span class="tag-pill">${t.targetFund === 'private' ? 'رصيد خاص' : 'أرصدة العملاء'}</span></td>
                  <td>${t.sourceName}</td>
                  <td>${t.receiptNumber}</td>
                  <td>${t.executor}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ========================================================
  // 6. قسم الديون (Debts)
  // ========================================================
  renderDebtsView() {
    const state = this.engine.getState();
    const debts = state.debts || [];
    const totalRemaining = debts.reduce((sum, d) => sum + (Number(d.remainingAmount) || 0), 0);
    const totalPaid = debts.reduce((sum, d) => sum + (Number(d.paidAmount) || 0), 0);
    const totalOriginal = debts.reduce((sum, d) => sum + (Number(d.originalAmount) || 0), 0);

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>ديون العملاء</h1>
        </div>
        <div class="page-actions-group">
          <button class="btn-primary-action" onclick="app.openModal('addDebtModal')">
            <i class="fa-solid fa-plus"></i> إضافة دين جديد
          </button>
        </div>
      </div>

      <div class="finance-cards-grid">
        <div class="finance-card">
          <div class="card-header">
            <span>إجمالي الديون المتبقية</span>
            <div class="card-icon-wrap"><i class="fa-solid fa-hand-holding-dollar"></i></div>
          </div>
          <div class="card-body">
            <div class="card-value" style="color:var(--warning-text);">
              ${totalRemaining.toLocaleString()} <span class="currency">ريال</span>
            </div>
          </div>
        </div>

        <div class="finance-card">
          <div class="card-header">
            <span>إجمالي المسدد</span>
            <i class="fa-solid fa-circle-check" style="color:var(--success-text);"></i>
          </div>
          <div class="card-body">
            <div class="card-value" style="color:var(--success-text); font-size:24px;">
              ${totalPaid.toLocaleString()} <span class="currency">ريال</span>
            </div>
          </div>
        </div>

        <div class="finance-card">
          <div class="card-header">
            <span>إجمالي الديون الصادرة</span>
            <i class="fa-solid fa-file-invoice-dollar"></i>
          </div>
          <div class="card-body">
            <div class="card-value" style="font-size:24px;">
              ${totalOriginal.toLocaleString()} <span class="currency">ريال</span>
            </div>
          </div>
        </div>
      </div>

      <div class="content-box">
        <div class="box-title-row">
          <h3>سجل الديون التفصيلي</h3>
          <span style="font-size:12px; color:var(--text-muted);">${debts.length} قيود ديون</span>
        </div>
        <div class="table-responsive">
          <table class="finance-table">
            <thead>
              <tr>
                <th>رقم الدين</th>
                <th>اسم العميل</th>
                <th>المبلغ الأصلي</th>
                <th>المسدد</th>
                <th>المتبقي</th>
                <th>آخر سداد</th>
                <th>الحالة</th>
                <th>إجراء</th>
              </tr>
            </thead>
            <tbody>
              ${debts.map(d => `
                <tr>
                  <td><strong>${d.id}</strong></td>
                  <td>
                    <div style="font-weight:700;">${d.customerName}</div>
                    <div style="font-size:11px; color:var(--text-muted);">${d.phone}</div>
                  </td>
                  <td>${Number(d.originalAmount).toLocaleString()} ريال</td>
                  <td style="color:var(--success-text); font-weight:700;">${Number(d.paidAmount).toLocaleString()} ريال</td>
                  <td style="color:var(--danger-text); font-weight:800;">${Number(d.remainingAmount).toLocaleString()} ريال</td>
                  <td style="font-size:11.5px; color:var(--text-muted);">${d.lastPaymentAt || 'لا يوجد سداد'}</td>
                  <td>
                    <span class="status-pill ${d.status === 'fully_paid' ? 'active' : d.status === 'partially_paid' ? 'pending' : 'settled'}">
                      ${d.status === 'fully_paid' ? 'مسدد بالكامل' : d.status === 'partially_paid' ? 'مسدد جزئياً' : 'مستحق'}
                    </span>
                  </td>
                  <td>
                    ${d.remainingAmount > 0 ? `
                      <button class="btn-bank-action" style="background:var(--primary-light); color:var(--primary); font-weight:700;" onclick="app.openRepayDebtModal('${d.id}')">
                        <i class="fa-solid fa-receipt"></i> سداد
                      </button>
                    ` : '<span style="color:var(--success-text); font-weight:700; font-size:12px;">مسدد</span>'}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ========================================================
  // 7. سجل كل العمليات (Transactions)
  // ========================================================
  renderTransactionsView() {
    const state = this.engine.getState();
    const transactions = state.transactions || [];

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>سجل العمليات المالية (Ledger)</h1>
        </div>
        <div class="page-actions-group">
          <button class="btn-primary-action" style="background:#ea580c;" onclick="app.syncFirebaseData()">
            <i class="fa-solid fa-fire"></i> جلب عمليات فايربيس
          </button>
          <button class="btn-primary-action" style="background:#475569;" onclick="app.exportTransactionsToCSV()">
            <i class="fa-solid fa-download"></i> تصدير CSV
          </button>
        </div>
      </div>

      <div class="content-box">
        <div class="box-title-row">
          <div style="position:relative; width: 320px;">
            <input type="text" placeholder="بحث برقم العملية أو العميل أو الإيصال..." 
              oninput="app.filterTransactionsTable(this.value)"
              class="form-control" style="padding-right:38px; border-radius:20px; font-size:13px;" />
            <i class="fa-solid fa-magnifying-glass" style="position:absolute; right:14px; top:50%; transform:translateY(-50%); color:var(--text-muted);"></i>
          </div>
          <span style="font-size:12px; color:var(--text-muted);">${transactions.length} عملية مسجلة</span>
        </div>

        <div class="table-responsive">
          <table class="finance-table" id="transactionsMasterTable">
            <thead>
              <tr>
                <th>رقم العملية</th>
                <th>النوع</th>
                <th>التاريخ والوقت</th>
                <th>المبلغ</th>
                <th>المصدر</th>
                <th>الوجهة</th>
                <th>الرصيد قبل</th>
                <th>الرصيد بعد</th>
                <th>المنفذ</th>
                <th>رقم الإيصال</th>
                <th>الإجراء</th>
              </tr>
            </thead>
            <tbody>
              ${transactions.map(t => `
                <tr style="${t.isReversed ? 'opacity:0.6; text-decoration:line-through;' : ''}">
                  <td><strong>${t.trxId}</strong></td>
                  <td><span class="trx-badge ${t.type.includes('recharge') ? 'recharge' : t.type.includes('debt') ? 'debt' : 'deposit'}">${t.typeName}</span></td>
                  <td style="font-size:11.5px; color:var(--text-muted);">${t.date}</td>
                  <td class="trx-amount-cell positive">${Number(t.amount).toLocaleString()} ريال</td>
                  <td>${t.sourceName}</td>
                  <td><strong>${t.destinationName}</strong></td>
                  <td>${Number(t.sourceBalanceBefore || 0).toLocaleString()}</td>
                  <td><strong>${Number(t.sourceBalanceAfter || 0).toLocaleString()}</strong></td>
                  <td style="font-size:12px;">${t.executor}</td>
                  <td><span class="tag-pill">${t.receiptNumber}</span></td>
                  <td>
                    <div style="display:flex; gap:4px;">
                      <button class="btn-bank-action" style="padding:4px 8px;" onclick="app.showTransactionReceipt('${t.trxId}')" title="عرض السند">
                        <i class="fa-solid fa-eye"></i>
                      </button>
                      ${!t.isReversed ? `
                        <button class="btn-bank-action" style="padding:4px 8px; color:var(--danger-text);" onclick="app.promptReverseTransaction('${t.trxId}')" title="قيد عكسي">
                          <i class="fa-solid fa-rotate-left"></i>
                        </button>
                      ` : '<span style="font-size:11px; color:var(--danger-text); font-weight:700;">معكوسة</span>'}
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  filterTransactionsTable(term) {
    const clean = term.toLowerCase().trim();
    const rows = document.querySelectorAll('#transactionsMasterTable tbody tr');
    rows.forEach(r => {
      const text = r.innerText.toLowerCase();
      r.style.display = text.includes(clean) ? '' : 'none';
    });
  }

  // ========================================================
  // 8. التقارير المالية الشاملة
  // ========================================================
  renderReportsView() {
    const summary = this.engine.getGeneralBalancesSummary();
    const audit = this.engine.getCustomersBalanceAudit();

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>التقارير المالية</h1>
        </div>
        <div class="page-actions-group">
          <button class="btn-primary-action" onclick="window.print()">
            <i class="fa-solid fa-print"></i> طباعة التقرير
          </button>
        </div>
      </div>

      <div class="content-box" style="margin-bottom:24px;">
        <h3 style="margin-bottom:14px;"><i class="fa-solid fa-file-invoice" style="color:var(--primary); margin-left:8px;"></i> الميزانية والسيولة المجمعة</h3>
        <table class="finance-table">
          <thead>
            <tr>
              <th>البند المحاسبي</th>
              <th>التصنيف</th>
              <th>الرصيد الحالي</th>
              <th>الحالة</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>إجمالي أرصدة العملاء</strong></td>
              <td>أموال عملاء</td>
              <td class="trx-amount-cell positive">${summary.customersTotal.toLocaleString()} ريال</td>
              <td>${audit.statusText} (${audit.customerCount} حساب)</td>
            </tr>
            <tr>
              <td><strong>الرصيد الخاص بمالك النظام</strong></td>
              <td>رأس مال خاص</td>
              <td class="trx-amount-cell positive">${summary.ownerPrivate.toLocaleString()} ريال</td>
              <td>مستقل عن أموال العملاء</td>
            </tr>
            <tr>
              <td><strong>رصيد المزود (Star Mobile)</strong></td>
              <td>أرصدة خدمات</td>
              <td class="trx-amount-cell" style="color:var(--color-provider);">${summary.provider.toLocaleString()} ريال</td>
              <td>مربوط عبر API</td>
            </tr>
            <tr>
              <td><strong>إجمالي الكاش</strong></td>
              <td>نقد سائل</td>
              <td class="trx-amount-cell positive">${summary.cash.toLocaleString()} ريال</td>
              <td>خزينة الصندوق</td>
            </tr>
            <tr>
              <td><strong>مجموع الحسابات البنكية</strong></td>
              <td>أرصدة مصرفية</td>
              <td class="trx-amount-cell" style="color:var(--color-banks);">${summary.banks.toLocaleString()} ريال</td>
              <td>حسابات معتمدة</td>
            </tr>
            <tr>
              <td><strong>إجمالي الديون القائمة</strong></td>
              <td>مستحق للمالك</td>
              <td class="trx-amount-cell" style="color:var(--warning-text);">${summary.totalDebts.toLocaleString()} ريال</td>
              <td>دفتر مستقل</td>
            </tr>
            <tr style="background:var(--primary-light); font-size:14px; font-weight:800;">
              <td><strong>إجمالي الأموال العامة</strong></td>
              <td>كاش + بنوك + مزود</td>
              <td style="color:var(--primary); font-size:16px;">${summary.totalGeneral.toLocaleString()} ريال</td>
              <td>السيولة الكلية</td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
  }

  // ========================================================
  // 9. التنبيهات الذكية
  // ========================================================
  renderAlertsView() {
    const state = this.engine.getState();
    const alerts = state.alerts || [];

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>التنبيهات والمراقبة</h1>
        </div>
      </div>

      <div class="content-box">
        ${alerts.length === 0 ? '<p style="text-align:center; color:var(--text-muted);">لا توجد تنبيهات جديدة حالياً.</p>' : ''}
        ${alerts.map(a => `
          <div class="alert-item-card ${a.type}">
            <div style="font-size:18px; color:var(--${a.type === 'warning' ? 'warning-text' : a.type === 'danger' ? 'danger-text' : 'info-text'});">
              <i class="fa-solid fa-circle-exclamation"></i>
            </div>
            <div style="flex:1;">
              <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                <strong style="font-size:13.5px;">${a.title}</strong>
                <span style="font-size:11px; color:var(--text-muted);">${a.date}</span>
              </div>
              <p style="font-size:12.5px; color:var(--text-muted);">${a.message}</p>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  // ========================================================
  // 10. سجل التدقيق الأمني (Audit Log)
  // ========================================================
  renderAuditLogsView() {
    const state = this.engine.getState();
    const logs = state.auditLogs || [];

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>سجل التدقيق والنشاط (Audit Log)</h1>
        </div>
      </div>

      <div class="content-box">
        <div class="table-responsive">
          <table class="finance-table">
            <thead>
              <tr>
                <th>المعرف</th>
                <th>المستخدم</th>
                <th>الدور</th>
                <th>العملية</th>
                <th>التاريخ والوقت</th>
                <th>IP الجهاز</th>
                <th>التفاصيل والملاحظات</th>
              </tr>
            </thead>
            <tbody>
              ${logs.map(l => `
                <tr>
                  <td><span class="tag-pill">${l.id}</span></td>
                  <td><strong>${l.user}</strong></td>
                  <td><span class="status-pill active">${l.role}</span></td>
                  <td>${l.actionTitle || l.action}</td>
                  <td style="font-size:12px; color:var(--text-muted);">${l.timestamp}</td>
                  <td style="font-family:monospace; font-size:12px;">${l.ip || '127.0.0.1'}</td>
                  <td>${l.details}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ========================================================
  // 11. قسم التسويات المالية (Settlements)
  // ========================================================
  renderSettlementsView() {
    const state = this.engine.getState();
    const settlements = state.settlements || [];
    const isSuperAdmin = this.auth.getCurrentUser()?.role === 'super_admin';

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>التسويات المحاسبية</h1>
        </div>
        ${isSuperAdmin ? `
          <div class="page-actions-group">
            <button class="btn-primary-action" onclick="app.openModal('settlementModal')">
              <i class="fa-solid fa-scale-balanced"></i> + إنشاء تسوية مالية
            </button>
          </div>
        ` : ''}
      </div>



      <div class="content-box">
        <div class="table-responsive">
          <table class="finance-table">
            <thead>
              <tr>
                <th>رقم التسوية</th>
                <th>الحساب</th>
                <th>الرصيد المتوقع</th>
                <th>الرصيد الفعلي</th>
                <th>الفارق</th>
                <th>السبب والمبرر</th>
                <th>المسؤول</th>
                <th>التاريخ</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              ${settlements.map(s => `
                <tr>
                  <td><strong>${s.id}</strong></td>
                  <td><strong>${s.accountName}</strong></td>
                  <td>${Number(s.expectedBalance).toLocaleString()} ريال</td>
                  <td><strong>${Number(s.actualBalance).toLocaleString()} ريال</strong></td>
                  <td class="trx-amount-cell ${s.difference >= 0 ? 'positive' : 'negative'}">
                    ${s.difference >= 0 ? `+${Number(s.difference).toLocaleString()}` : Number(s.difference).toLocaleString()} ريال
                  </td>
                  <td>${s.reason}</td>
                  <td>${s.executor}</td>
                  <td style="font-size:12px;">${s.date}</td>
                  <td><span class="status-pill active">${s.status}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ========================================================
  // 12. الإعدادات والصلاحيات (Settings)
  // ========================================================
  renderSettingsView() {
    const state = this.engine.getState();
    const config = this.provider.getConfig();
    const users = state.users || [];

    return `
      <div class="page-header">
        <div class="page-title-box">
          <h1>إعدادات النظام</h1>
        </div>
      </div>

      <div class="dashboard-sections-grid">
        <div class="content-box">
          <h3 style="margin-bottom:16px;"><i class="fa-solid fa-server" style="color:var(--primary); margin-left:8px;"></i> إعدادات واجهة المزود (Star Mobile API)</h3>
          <form onsubmit="app.saveProviderSettings(event)">
            <div class="login-field">
              <label>رابط خادم المزود (API Base URL)</label>
              <input type="text" id="settingApiUrl" class="form-control" value="${config.apiUrl}" required />
            </div>
            <div class="login-field">
              <label>مفتاح التوثيق (API Key)</label>
              <input type="password" id="settingApiKey" class="form-control" value="${config.apiKey}" required />
            </div>
            <div style="display:flex; justify-content:flex-end;">
              <button type="submit" class="btn-primary">حفظ إعدادات المزود</button>
            </div>
          </form>
        </div>

        <div class="content-box">
          <h3 style="margin-bottom:16px;"><i class="fa-solid fa-shield-halved" style="color:var(--primary); margin-left:8px;"></i> المستخدمون والأدوار</h3>
          <div style="display:flex; flex-direction:column; gap:10px;">
            ${users.map(u => `
              <div style="display:flex; justify-content:space-between; align-items:center; padding:10px 14px; background:var(--bg-subtle); border-radius:var(--radius-sm);">
                <div>
                  <div style="font-weight:700;">${u.name}</div>
                  <div style="font-size:11px; color:var(--text-muted); font-family:monospace;">${u.phone}</div>
                </div>
                <span class="status-pill active">${u.roleTitle || u.role}</span>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;
  }

  saveProviderSettings(e) {
    e.preventDefault();
    const apiUrl = document.getElementById('settingApiUrl').value.trim();
    const apiKey = document.getElementById('settingApiKey').value.trim();
    this.provider.updateConfig({ apiUrl, apiKey });
    alert('تم حفظ إعدادات المزود بنجاح!');
  }

  toggleDashboardBankDropdown(e) {
    if (e) e.stopPropagation();
    const dropdown = document.getElementById('dashboardBankDropdown');
    const chevron = document.getElementById('bankDropdownChevron');
    if (!dropdown) return;
    const isHidden = dropdown.style.display === 'none' || dropdown.style.display === '';
    dropdown.style.display = isHidden ? 'flex' : 'none';
    if (chevron) {
      chevron.className = isHidden ? 'fa-solid fa-chevron-up' : 'fa-solid fa-chevron-down';
    }
  }

  // ========================================================
  // النوافذ المنبثقة التفاعلية (Modals)
  // ========================================================
  openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.add('active');
    }
  }

  closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.remove('active');
    }
  }

  openRechargeForCustomer(customerId) {
    this.openModal('rechargeModal');
    const select = document.getElementById('rechargeCustomerSelect');
    if (select) select.value = customerId;
  }

  openBankDepositModal(bankId) {
    const bank = (this.engine.getState().accounts.bankAccounts || []).find(b => String(b.id) === String(bankId));
    if (!bank) {
      window.showToast('تعذر العثور على الحساب البنكي المحدد', 'error');
      return;
    }

    const idInput = document.getElementById('bankOpBankId');
    const typeInput = document.getElementById('bankOpType');
    const nameEl = document.getElementById('bankOpBankName');
    const balEl = document.getElementById('bankOpBankCurrentBal');
    const titleText = document.getElementById('bankOpModalTitleText');
    const iconEl = document.getElementById('bankOpModalIcon');
    const labelEl = document.getElementById('bankOpAmountLabel');
    const btnText = document.getElementById('bankOpBtnText');
    const submitBtn = document.getElementById('bankOpSubmitBtn');
    const amountInput = document.getElementById('bankOpAmount');
    const receiptInput = document.getElementById('bankOpReceipt');
    const notesInput = document.getElementById('bankOpNotes');

    if (idInput) idInput.value = bank.id;
    if (typeInput) typeInput.value = 'deposit';
    if (nameEl) nameEl.textContent = bank.bankName;
    if (balEl) balEl.textContent = `${Number(bank.balance || 0).toLocaleString()} ريال`;
    if (titleText) titleText.textContent = `إيداع في حساب ${bank.bankName}`;
    if (iconEl) {
      iconEl.className = 'fa-solid fa-circle-arrow-down';
      iconEl.style.color = 'var(--success-text, #10b981)';
    }
    if (labelEl) labelEl.textContent = 'مبلغ الإيداع (ريال)';
    if (btnText) btnText.textContent = 'تأكيد الإيداع البنكي';
    if (submitBtn) {
      submitBtn.style.background = '#059669';
      submitBtn.style.borderColor = '#059669';
    }
    if (amountInput) amountInput.value = '';
    if (receiptInput) receiptInput.value = '';
    if (notesInput) notesInput.value = '';

    this.openModal('bankOperationModal');
  }

  openBankWithdrawModal(bankId) {
    const bank = (this.engine.getState().accounts.bankAccounts || []).find(b => String(b.id) === String(bankId));
    if (!bank) {
      window.showToast('تعذر العثور على الحساب البنكي المحدد', 'error');
      return;
    }

    const idInput = document.getElementById('bankOpBankId');
    const typeInput = document.getElementById('bankOpType');
    const nameEl = document.getElementById('bankOpBankName');
    const balEl = document.getElementById('bankOpBankCurrentBal');
    const titleText = document.getElementById('bankOpModalTitleText');
    const iconEl = document.getElementById('bankOpModalIcon');
    const labelEl = document.getElementById('bankOpAmountLabel');
    const btnText = document.getElementById('bankOpBtnText');
    const submitBtn = document.getElementById('bankOpSubmitBtn');
    const amountInput = document.getElementById('bankOpAmount');
    const receiptInput = document.getElementById('bankOpReceipt');
    const notesInput = document.getElementById('bankOpNotes');

    if (idInput) idInput.value = bank.id;
    if (typeInput) typeInput.value = 'withdraw';
    if (nameEl) nameEl.textContent = bank.bankName;
    if (balEl) balEl.textContent = `${Number(bank.balance || 0).toLocaleString()} ريال`;
    if (titleText) titleText.textContent = `سحب من حساب ${bank.bankName}`;
    if (iconEl) {
      iconEl.className = 'fa-solid fa-circle-arrow-up';
      iconEl.style.color = 'var(--danger-text, #ef4444)';
    }
    if (labelEl) labelEl.textContent = 'مبلغ السحب (ريال)';
    if (btnText) btnText.textContent = 'تأكيد السحب البنكي';
    if (submitBtn) {
      submitBtn.style.background = '#dc2626';
      submitBtn.style.borderColor = '#dc2626';
    }
    if (amountInput) amountInput.value = '';
    if (receiptInput) receiptInput.value = '';
    if (notesInput) notesInput.value = '';

    this.openModal('bankOperationModal');
  }

  filterTransactionsByBank(bankId) {
    const state = this.engine.getState();
    const bank = (state.accounts.bankAccounts || []).find(b => String(b.id) === String(bankId));
    if (!bank) {
      window.showToast('تعذر العثور على الحساب البنكي', 'error');
      return;
    }

    const bankTrx = (state.transactions || []).filter(t => 
      String(t.bankId) === String(bankId) || 
      (t.sourceName && t.sourceName.includes(bank.bankName)) || 
      (t.destinationName && t.destinationName.includes(bank.bankName))
    );

    const body = document.getElementById('bankStatementModalBody');
    const titleEl = document.getElementById('bankStatementBankName');
    const balEl = document.getElementById('bankStatementBankBal');
    if (titleEl) titleEl.textContent = bank.bankName;
    if (balEl) balEl.textContent = `${Number(bank.balance || 0).toLocaleString()} ريال`;

    if (body) {
      if (bankTrx.length === 0) {
        body.innerHTML = `
          <div style="text-align:center; padding:35px 20px; color:var(--text-muted);">
            <i class="fa-solid fa-folder-open" style="font-size:38px; margin-bottom:12px; opacity:0.5; color:var(--primary);"></i>
            <h4 style="font-weight:700; color:var(--text-main); margin-bottom:6px;">لا توجد حركات مسجلة</h4>
            <p style="font-size:13px;">لم يتم تسجيل أي عمليات إيداع أو سحب أو تغذية مرتبطة بحساب "${bank.bankName}" حتى الآن.</p>
          </div>
        `;
      } else {
        body.innerHTML = `
          <table class="data-table" style="width:100%; font-size:12px;">
            <thead>
              <tr>
                <th>رقم القيد</th>
                <th>نوع الحركة</th>
                <th>التاريخ</th>
                <th>المبلغ</th>
                <th>البيان</th>
                <th>رقم السند</th>
              </tr>
            </thead>
            <tbody>
              ${bankTrx.map(t => `
                <tr>
                  <td><strong>${t.trxId}</strong></td>
                  <td><span class="tag-pill" style="font-size:11px;">${t.typeName}</span></td>
                  <td style="font-size:11px; color:var(--text-muted);">${t.date}</td>
                  <td style="font-weight:700; color:var(--primary); font-size:13px;">${Number(t.amount).toLocaleString()} ريال</td>
                  <td>${t.description || t.sourceName || '-'}</td>
                  <td><span class="tag-pill">${t.receiptNumber || '-'}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      }
    }

    this.openModal('bankStatementModal');
  }

  openEditBankModal(bankId) {
    const bank = (this.engine.getState().accounts.bankAccounts || []).find(b => String(b.id) === String(bankId));
    if (!bank) {
      window.showToast('الحساب البنكي غير موجود', 'error');
      return;
    }
    const idInput = document.getElementById('editBankId');
    const nameInput = document.getElementById('editBankName');
    const holderInput = document.getElementById('editBankAccountHolder');
    const numberInput = document.getElementById('editBankAccountNumber');

    if (idInput) idInput.value = bank.id;
    if (nameInput) nameInput.value = bank.bankName || '';
    if (holderInput) holderInput.value = bank.accountHolder || bank.accountName || '';
    if (numberInput) numberInput.value = bank.accountNumber || '';

    this.openModal('editBankModal');
  }

  async deleteBank(bankId, bankName) {
    const ok = await window.showAppConfirm(`هل أنت متأكد من رغبتك في حذف حساب "${bankName}" نهائياً من قاعدة البيانات؟`, 'حذف حساب بنكي', 'danger');
    if (!ok) return;

    try {
      if (window.firebaseService && typeof window.firebaseService.deleteBankAccount === 'function') {
        await window.firebaseService.deleteBankAccount(bankId);
      } else {
        this.engine.deleteBankAccount(bankId);
      }
      window.showToast(`تم حذف حساب "${bankName}" بنجاح.`, 'success');
      this.renderCurrentView();
    } catch (e) {
      window.showToast(e.message || 'حدث خطأ أثناء حذف الحساب البنكي', 'error');
    }
  }

  openRepayDebtModal(debtId) {
    const debt = (this.engine.getState().debts || []).find(d => d.id === debtId);
    if (!debt) return;
    this.openModal('repayDebtModal');
    const hiddenInput = document.getElementById('repayDebtIdHidden');
    const infoEl = document.getElementById('repayDebtInfoText');
    const amountInput = document.getElementById('repayDebtAmount');
    if (hiddenInput) hiddenInput.value = debtId;
    if (infoEl) {
      infoEl.innerHTML = `العميل: <strong>${debt.customerName}</strong> | المبلغ المتبقي: <strong style="color:var(--color-danger);">${Number(debt.remainingAmount).toLocaleString()} ريال</strong>`;
    }
    if (amountInput) amountInput.value = debt.remainingAmount;
  }

  async refreshProviderBalance() {
    const btns = document.querySelectorAll('[onclick="app.refreshProviderBalance()"]');
    btns.forEach(b => {
      b.disabled = true;
      b.innerHTML = '<i class="fa-solid fa-arrows-rotate fa-spin"></i> جاري الاستعلام...';
    });
    try {
      const res = await this.provider.queryBalance();
      if (res.success) {
        const userInfo = res.user ? `\nحساب الوكيل: ${res.user}` : '';
        const curr = res.currency === 'YER' ? 'ريال يمني' : (res.currency || 'ريال');
        alert(`تم جلب رصيد المزود بنجاح!\nالرصيد المتاح: ${Number(res.balance).toLocaleString()} ${curr}${userInfo}\nزمن الاستجابة: ${res.ping || 0} ms`);
        this.navigate(this.currentView);
      } else {
        alert(`تعذر الاستعلام من المزود:\n${res.error || 'خطأ غير معروف'}`);
      }
    } catch (e) {
      alert(`تعذر الاستعلام: ${e.message}`);
    } finally {
      btns.forEach(b => {
        b.disabled = false;
        b.innerHTML = '<i class="fa-solid fa-arrows-rotate"></i> تحديث الرصيد';
      });
    }
  }

  showTransactionReceipt(trxId) {
    const trx = (this.engine.getState().transactions || []).find(t => t.trxId === trxId);
    if (!trx) return;

    const receiptHtml = `
      <div style="text-align:center; padding-bottom:16px; border-bottom:2px dashed var(--border-color); margin-bottom:16px;">
        <img src="assets/images/logo.jpg" style="width:60px; height:60px; border-radius:14px; object-fit:cover; margin-bottom:8px;" onerror="this.src='assets/images/log.png'" />
        <h2 style="font-size:18px; color:var(--primary); font-weight:800;">القحوم للسداد الإلكتروني</h2>
        <span style="font-size:12px; color:var(--text-muted);">سند قيد مالي إلكتروني معتمد</span>
      </div>

      <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
        <span style="font-size:12px; color:var(--text-muted);">رقم العملية (Transaction ID):</span>
        <strong style="color:var(--primary); font-family:monospace;">${trx.trxId}</strong>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
        <span style="font-size:12px; color:var(--text-muted);">نوع الحركة:</span>
        <strong>${trx.typeName}</strong>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
        <span style="font-size:12px; color:var(--text-muted);">التاريخ والوقت:</span>
        <strong style="font-size:12px;">${trx.date}</strong>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
        <span style="font-size:12px; color:var(--text-muted);">المبلغ:</span>
        <strong style="font-size:18px; color:var(--color-success);">${Number(trx.amount).toLocaleString()} ريال يمني</strong>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
        <span style="font-size:12px; color:var(--text-muted);">الطرف المصدر:</span>
        <strong>${trx.sourceName}</strong>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
        <span style="font-size:12px; color:var(--text-muted);">الطرف الوجهة:</span>
        <strong>${trx.destinationName}</strong>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
        <span style="font-size:12px; color:var(--text-muted);">الرصيد قبل العملية:</span>
        <strong>${Number(trx.sourceBalanceBefore || 0).toLocaleString()} ريال</strong>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
        <span style="font-size:12px; color:var(--text-muted);">الرصيد بعد العملية:</span>
        <strong>${Number(trx.sourceBalanceAfter || 0).toLocaleString()} ريال</strong>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
        <span style="font-size:12px; color:var(--text-muted);">المستخدم المنفذ:</span>
        <strong>${trx.executor}</strong>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:10px;">
        <span style="font-size:12px; color:var(--text-muted);">رقم الإيصال/المرجع:</span>
        <strong>${trx.receiptNumber}</strong>
      </div>
      <div style="background:var(--bg-scaffold); padding:10px; border-radius:var(--radius-sm); margin-top:14px; font-size:12px;">
        <strong>البيان:</strong> ${trx.description}
      </div>
    `;

    document.getElementById('receiptModalBody').innerHTML = receiptHtml;
    this.openModal('receiptModal');
  }

  promptReverseTransaction(trxId) {
    const state = this.engine.getState();
    const trx = (state.transactions || []).find(t => t.trxId === trxId);
    const input = document.getElementById('reverseTrxIdInput');
    const reasonInput = document.getElementById('reverseTrxReason');
    const detailsEl = document.getElementById('reverseTrxDetailsText');

    if (input) input.value = trxId;
    if (reasonInput) reasonInput.value = '';
    if (detailsEl && trx) {
      detailsEl.textContent = `العملية: ${trx.typeName} | المبلغ: ${Number(trx.amount).toLocaleString()} ريال | الطرف: ${trx.destinationName || trx.sourceName}`;
    }
    this.openModal('reverseTrxModal');
  }

  performGlobalSearch(query) {
    const q = query.toLowerCase().trim();
    const state = this.engine.getState();

    // البحث في العملاء
    const foundCustomers = (state.customers || []).filter(c =>
      c.name.toLowerCase().includes(q) || c.phone.includes(q) || c.accountNumber.includes(q)
    );

    // البحث في العمليات
    const foundTrx = (state.transactions || []).filter(t =>
      t.trxId.toLowerCase().includes(q) || t.receiptNumber.toLowerCase().includes(q) || t.destinationName.toLowerCase().includes(q)
    );

    if (foundCustomers.length > 0) {
      this.navigate('customers');
      setTimeout(() => this.filterCustomersTable(q), 100);
    } else if (foundTrx.length > 0) {
      this.navigate('transactions');
      setTimeout(() => this.filterTransactionsTable(q), 100);
    }
  }

  exportCustomersToCSV() {
    const customers = this.engine.getState().customers || [];
    let csv = '\uFEFFالاسم,الهاتف,الحساب,الرصيد,الدين,العمليات\n';
    customers.forEach(c => {
      csv += `"${c.name}","${c.phone}","${c.accountNumber}",${c.balance},${c.debt},${c.totalOperations}\n`;
    });
    this.downloadFile(csv, 'alqahoum_customers.csv', 'text/csv;charset=utf-8;');
  }

  exportTransactionsToCSV() {
    const trx = this.engine.getState().transactions || [];
    let csv = '\uFEFFرقم العملية,النوع,التاريخ,المبلغ,المصدر,الوجهة,المنفذ,الإيصال\n';
    trx.forEach(t => {
      csv += `"${t.trxId}","${t.typeName}","${t.date}",${t.amount},"${t.sourceName}","${t.destinationName}","${t.executor}","${t.receiptNumber}"\n`;
    });
    this.downloadFile(csv, 'alqahoum_transactions.csv', 'text/csv;charset=utf-8;');
  }

  downloadFile(content, fileName, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  // ========================================================
  // 12. صفحة إرسال الإشعارات العامة لجميع العملاء (Broadcast)
  // ========================================================
  async renderNotificationsView() {
    const pageContent = document.getElementById('pageContentContainer');
    if (!pageContent) return;

    pageContent.innerHTML = `
      <div style="padding:50px 20px; text-align:center;">
        <i class="fa-solid fa-spinner fa-spin" style="font-size:36px; color:var(--primary);"></i>
        <p style="margin-top:14px; color:var(--text-muted); font-size:14px; font-weight:600;">جاري تحميل سجل الإعلانات العامة من السحابة...</p>
      </div>
    `;

    try {
      const data = await this.firebase.fetchBroadcastNotifications();
      const announcements = data.announcements || [];

      pageContent.innerHTML = `
        <div class="page-header">
          <div class="page-title-box">
            <h1><i class="fa-solid fa-bullhorn" style="color:var(--primary); margin-left:8px;"></i> إرسال إشعارات للعملاء</h1>
            <span style="font-size:12px; color:var(--text-muted);">بث فوري لجميع مستخدمي تطبيق القحوم موبايل (يظهر كإشعار في شريط الجوال وفي شاشة الإعلانات بالتطبيق)</span>
          </div>
          <div class="page-actions-group">
            <span class="badge" style="background:rgba(16,185,129,0.1); color:#10b981; border:1px solid rgba(16,185,129,0.2); padding:8px 14px; border-radius:20px; font-weight:700; font-size:12px; display:inline-flex; align-items:center; gap:6px;">
              <i class="fa-solid fa-signal" style="font-size:11px;"></i> البث السحابي المباشر متصل
            </span>
          </div>
        </div>

        <div style="display:grid; grid-template-columns: 1fr; gap:24px;">
          <!-- بطاقة إنشاء وبث الإشعار -->
          <div class="finance-card" style="border-top-color:var(--primary); padding:24px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
              <h3 style="font-size:16px; font-weight:700; margin:0; display:flex; align-items:center; gap:8px;">
                <i class="fa-solid fa-paper-plane" style="color:var(--primary);"></i> إنشاء إشعار عام جديد
              </h3>
              <span style="font-size:12px; color:var(--text-muted);">سيصل فوراً لجميع العملاء في شريط الجوال</span>
            </div>

            <form onsubmit="app.handleSendBroadcastNotification(event)">
              <div class="login-field" style="margin-bottom:14px;">
                <label style="font-size:13px; font-weight:600; margin-bottom:6px; display:block;">عنوان الإشعار *</label>
                <input type="text" id="broadcastNotifTitle" class="form-control" placeholder="اكتب عنوان الإشعار هنا..." required />
              </div>

              <div class="login-field" style="margin-bottom:16px;">
                <label style="font-size:13px; font-weight:600; margin-bottom:6px; display:block;">نص الإشعار / الرسالة للعملاء *</label>
                <textarea id="broadcastNotifBody" class="form-control" rows="3" placeholder="اكتب نص الإشعار هنا بالتفصيل ليظهر للعميل..." required style="resize:vertical;"></textarea>
              </div>

              <div style="display:flex; justify-content:flex-end;">
                <button type="submit" id="broadcastSubmitBtn" class="btn-primary" style="background:#B20443; border-color:#B20443; padding:10px 28px; font-weight:700;">
                  <i class="fa-solid fa-paper-plane" style="margin-left:6px;"></i> إرسال الإشعار لجميع العملاء الآن
                </button>
              </div>
            </form>
          </div>

          <!-- بطاقة سجل الإعلانات العامة السابقة -->
          <div class="finance-card" style="border-top-color:#0284c7; padding:20px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px; flex-wrap:wrap; gap:10px;">
              <h3 style="font-size:16px; font-weight:700; margin:0; display:flex; align-items:center; gap:8px;">
                <i class="fa-solid fa-clock-rotate-left" style="color:#0284c7;"></i> سجل الإعلانات العامة المنشورة (${announcements.length})
              </h3>
              <div style="display:flex; gap:8px;">
                ${announcements.length > 0 ? `
                  <button class="tag-pill" style="cursor:pointer; background:rgba(239,68,68,0.1); color:#ef4444; border:1px solid rgba(239,68,68,0.3); font-weight:700; padding:6px 14px; transition:0.2s;" onclick="app.clearAllBroadcastNotifications()" title="حذف جميع الإشعارات وتفريغ شاشة التطبيق">
                    <i class="fa-solid fa-trash-can" style="margin-left:4px;"></i> حذف جميع الإشعارات
                  </button>
                ` : ''}
                <button class="tag-pill" style="cursor:pointer; background:#f0f9ff; color:#0284c7; border:1px solid #bae6fd; font-weight:600; padding:6px 14px;" onclick="app.renderNotificationsView()">
                  <i class="fa-solid fa-arrows-rotate" style="margin-left:4px;"></i> تحديث السجل
                </button>
              </div>
            </div>

            ${announcements.length === 0 ? `
              <div style="padding:40px 20px; text-align:center; color:var(--text-muted);">
                <i class="fa-regular fa-bell-slash" style="font-size:36px; color:#cbd5e1; margin-bottom:10px;"></i>
                <p style="margin:0; font-size:13px;">لا توجد إعلانات عامة منشورة حالياً. استخدم النموذج بالأعلى لإرسال إشعار للعملاء.</p>
              </div>
            ` : `
              <div class="table-responsive">
                <table class="finance-table">
                  <thead>
                    <tr>
                      <th style="width:170px;">التاريخ والوقت</th>
                      <th style="width:240px;">العنوان</th>
                      <th>نص الإشعار</th>
                      <th style="width:120px;">المرسل</th>
                      <th style="width:80px; text-align:center;">إجراء</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${announcements.map(a => `
                      <tr>
                        <td style="font-size:12px; color:var(--text-muted); font-family:monospace;">${a.date || a.createdAt?.split('T')[0] || '-'}</td>
                        <td style="font-weight:700; color:var(--text-main); font-size:13px;">${a.title}</td>
                        <td style="font-size:13px; color:var(--text-muted); line-height:1.5;">${a.body}</td>
                        <td style="font-size:12px;"><span class="tag-pill">${a.sender || 'إدارة القحوم'}</span></td>
                        <td style="text-align:center;">
                          <button onclick="app.deleteBroadcastNotification('${a.id}', '${a.title.replace(/'/g, "\\'")}')" title="حذف هذا الإشعار من التطبيق" style="background:rgba(239,68,68,0.08); border:1px solid rgba(239,68,68,0.2); color:#ef4444; width:30px; height:30px; border-radius:6px; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; transition:0.2s;" onmouseover="this.style.background='#ef4444';this.style.color='#fff';" onmouseout="this.style.background='rgba(239,68,68,0.08)';this.style.color='#ef4444';">
                            <i class="fa-solid fa-trash-can" style="font-size:12px;"></i>
                          </button>
                        </td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            `}
          </div>
        </div>
      `;
    } catch (err) {
      pageContent.innerHTML = `
        <div style="padding:40px; text-align:center; color:var(--color-danger);">
          <i class="fa-solid fa-triangle-exclamation" style="font-size:32px;"></i>
          <p style="margin-top:12px; font-weight:700;">فشل تحميل صفحة الإشعارات: ${err.message}</p>
          <button class="btn-primary" onclick="app.renderNotificationsView()" style="margin-top:10px;">إعادة المحاولة</button>
        </div>
      `;
    }
  }

  async handleSendBroadcastNotification(e) {
    e.preventDefault();
    const title = (document.getElementById('broadcastNotifTitle')?.value || '').trim();
    const body = (document.getElementById('broadcastNotifBody')?.value || '').trim();
    const type = 'general';

    if (!title || !body) {
      window.showToast('يرجى كتابة عنوان الإشعار ومحتوى الرسالة.', 'warning');
      return;
    }

    const btn = document.getElementById('broadcastSubmitBtn');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري البث لجميع العملاء...';
    }

    try {
      await this.firebase.sendBroadcastNotification({ title, body, type });
      window.showToast('تم بث الإشعار العام لجميع مستخدمي التطبيق بنجاح!', 'success');
      this.renderNotificationsView();
    } catch (err) {
      window.showToast(err.message || 'حدث خطأ أثناء إرسال الإشعار', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  async deleteBroadcastNotification(notificationId, title) {
    const ok = await window.showAppConfirm(`هل تريد حذف الإعلان "${title}" نهائياً من شاشة إعلانات التطبيق؟`, 'حذف الإعلان العام', 'danger');
    if (!ok) return;

    try {
      await this.firebase.deleteBroadcastNotification(notificationId);
      window.showToast('تم حذف الإعلان من التطبيق بنجاح.', 'success');
      this.renderNotificationsView();
    } catch (err) {
      window.showToast(err.message || 'حدث خطأ أثناء حذف الإعلان', 'error');
    }
  }

  async clearAllBroadcastNotifications() {
    const ok = await window.showAppConfirm('هل أنت متأكد من رغبتك في حذف جميع الإعلانات العامة نهائياً؟\nسيتم تفريغ شاشة إعلانات التطبيق لدى جميع العملاء فوراً.', 'حذف جميع الإشعارات', 'danger');
    if (!ok) return;

    try {
      await this.firebase.clearAllBroadcastNotifications();
      window.showToast('تم مسح وحذف جميع الإعلانات العامة بنجاح.', 'success');
      this.renderNotificationsView();
    } catch (err) {
      window.showToast(err.message || 'حدث خطأ أثناء تفريغ الإشعارات', 'error');
    }
  }
}

// إنشاء الكائن وتشغيله عند تحميل DOM
document.addEventListener('DOMContentLoaded', () => {
  window.app = new AppController();
});
