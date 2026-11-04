/**
 * auth.js - إدارة تسجيل الدخول والصلاحيات والأدوار لنظام القحوم
 */

const SESSION_USER_KEY = 'alqahoum_active_session_v1';

class AuthManager {
  constructor(engine) {
    this.engine = engine;
    this.currentUser = this.loadSession();
  }

  loadSession() {
    try {
      const data = sessionStorage.getItem(SESSION_USER_KEY);
      if (data) return JSON.parse(data);
    } catch (_) {}
    return null;
  }

  saveSession(user) {
    this.currentUser = user;
    sessionStorage.setItem(SESSION_USER_KEY, JSON.stringify(user));
  }

  clearSession() {
    this.currentUser = null;
    sessionStorage.removeItem(SESSION_USER_KEY);
  }

  isAuthenticated() {
    return this.currentUser !== null;
  }

  getCurrentUser() {
    return this.currentUser;
  }

  /**
   * تسجيل الدخول والتحقق من الهاتف وكلمة المرور
   */
  async login(phone, password) {
    // محاكاة تأخير بسيط واقعي لشبكة الأمان
    await new Promise((resolve) => setTimeout(resolve, 400));

    const state = this.engine.getState();
    const users = state.users || [];

    const toEng = window.toEnglishDigits || ((s) => s);
    const cleanPhone = toEng(String(phone || '').trim());
    const cleanPass = String(password || '').trim();

    const user = users.find(
      (u) => u.phone === cleanPhone && u.password === cleanPass && u.status === 'active'
    );

    if (!user) {
      throw new Error('رقم الهاتف أو كلمة المرور غير صحيحة. يرجى التأكد من البيانات.');
    }

    const sessionUser = {
      id: user.id,
      name: user.name,
      phone: user.phone,
      role: user.role,
      roleTitle: user.roleTitle,
      loggedInAt: new Date().toISOString()
    };

    this.saveSession(sessionUser);

    // تسجيل التدقيق الأمني
    this.engine.logAudit(state, {
      user: user.name,
      role: user.role,
      action: 'login',
      actionTitle: 'تسجيل دخول للنظام',
      details: `تم تسجيل الدخول بنجاح من رقم الهاتف ${cleanPhone}`
    });
    this.engine.saveState(state);

    return sessionUser;
  }

  /**
   * تسجيل الخروج
   */
  logout() {
    if (this.currentUser) {
      const state = this.engine.getState();
      this.engine.logAudit(state, {
        user: this.currentUser.name,
        role: this.currentUser.role,
        action: 'logout',
        actionTitle: 'تسجيل خروج من النظام',
        details: 'قام المستخدم بإنهاء الجلسة وتسجيل الخروج'
      });
      this.engine.saveState(state);
    }
    this.clearSession();
  }

  /**
   * مصفوفة الصلاحيات حسب الدور
   */
  hasPermission(permission) {
    if (!this.currentUser) return false;
    const role = this.currentUser.role;

    // Super Admin يمتلك جميع الصلاحيات
    if (role === 'super_admin') return true;

    const permissions = {
      accountant: [
        'view_dashboard',
        'view_customers',
        'recharge_customer',
        'view_banks',
        'view_cash',
        'view_provider',
        'repay_debt',
        'view_debts',
        'view_reports',
        'view_transactions'
      ],
      support: [
        'view_dashboard',
        'view_customers',
        'view_transactions',
        'view_debts',
        'view_provider'
      ],
      admin: [
        'view_dashboard',
        'view_customers',
        'recharge_customer',
        'view_banks',
        'manage_banks',
        'view_cash',
        'view_provider',
        'deposit_provider',
        'issue_debt',
        'repay_debt',
        'view_debts',
        'view_reports',
        'view_transactions',
        'reverse_transaction',
        'view_audit_logs'
      ]
    };

    const allowed = permissions[role] || [];
    return allowed.includes(permission);
  }
}

// تصدير الكائن عالمياً
window.authManager = new AuthManager(window.accountingEngine);
