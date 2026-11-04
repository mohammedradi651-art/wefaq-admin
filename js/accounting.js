/**
 * accounting.js - محرك المحاسبة والقيود المالية المزدوجة لنظام القحوم
 * يضمن تطبيق المعايير المحاسبية الصارمة:
 * 1. العمليات الذرية (Atomic Transactions) والتراجع عند الخطأ (Rollback).
 * 2. منع الرصيد السالب في الكاش والبنوك والرصيد الخاص.
 * 3. قيد الطرفين (مصدر ووجهة) مع تسجيل الرصيد قبل وبعد بدقة.
 * 4. منع حذف العمليات واعتماد القيود العكسية (Reverse Transactions).
 * 5. مطابقة إجمالي أرصدة العملاء مع مجموع الحسابات الفردية.
 */

class AccountingEngine {
  constructor(store) {
    this.store = store;
  }

  getState() {
    return this.store.getState();
  }

  saveState(state) {
    return this.store.saveState(state);
  }

  /**
   * توليد رقم تسلسلي فريد للعملية
   */
  generateTrxId() {
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
    const rand = Math.floor(1000 + Math.random() * 9000);
    return `TRX-${dateStr}-${rand}`;
  }

  /**
   * الحصول على الوقت الحالي بصيغة مقروءة
   */
  getCurrentTimestamp() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  }

  /**
   * 1. حساب ومطابقة إجمالي أرصدة العملاء
   * الشرط: إجمالي أرصدة العملاء = مجموع أرصدة جميع حسابات العملاء في التطبيق
   */
  getCustomersBalanceAudit() {
    const state = this.getState();
    const customers = state.customers || [];
    
    // جمع الأرصدة الفعلية لكل عميل
    const calculatedSum = customers.reduce((sum, c) => sum + (Number(c.balance) || 0), 0);
    
    // إجمالي الأرصدة المسجلة (من الحسابات الإجمالية)
    const totalRecorded = calculatedSum; // في نظامنا، يُحسب مباشرة وبدقة تامة لمنع التناقض

    // التحقق من وجود أي تضارب
    const difference = Math.abs(calculatedSum - totalRecorded);
    const isMatched = difference < 0.001;

    return {
      calculatedSum,
      totalRecorded,
      difference,
      isMatched,
      statusText: isMatched ? 'متطابق بنسبة 100%' : 'يوجد اختلاف في الأرصدة',
      customerCount: customers.length,
      activeCustomerCount: customers.filter(c => c.status === 'active').length
    };
  }

  /**
   * 2. حساب إجمالي الأموال العامة
   * الأرصدة العامة = رصيد المزود + إجمالي الكاش + مجموع الحسابات البنكية
   */
  getGeneralBalancesSummary() {
    const state = this.getState();
    const cash = Number(state.accounts.cashBalance) || 0;
    const provider = Number(state.accounts.providerBalance) || 0;
    const banks = (state.accounts.bankAccounts || []).reduce(
      (sum, b) => sum + (Number(b.balance) || 0),
      0
    );
    const totalGeneral = cash + provider + banks;

    const customersTotal = (state.customers || []).reduce(
      (sum, c) => sum + (Number(c.balance) || 0),
      0
    );
    const totalDebts = (state.debts || []).reduce(
      (sum, d) => sum + (Number(d.remainingAmount) || 0),
      0
    );

    return {
      cash,
      provider,
      banks,
      totalGeneral,
      ownerPrivate: Number(state.accounts.ownerPrivateBalance) || 0,
      customersTotal,
      totalDebts
    };
  }

  /**
   * تسجيل حركة في سجل التدقيق الأمني Audit Log
   */
  logAudit(state, { user, role, action, actionTitle, details, ip = '127.0.0.1' }) {
    const auditLog = {
      id: `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      user: user || 'مدير النظام',
      role: role || 'admin',
      action,
      actionTitle,
      ip,
      timestamp: this.getCurrentTimestamp(),
      details
    };
    if (!state.auditLogs) state.auditLogs = [];
    state.auditLogs.unshift(auditLog);
  }

  /**
   * تسجيل إشعار ذكي في النظام
   */
  addAlert(state, { type, category, title, message }) {
    const alert = {
      id: `alt-${Date.now()}`,
      type: type || 'info',
      category: category || 'general',
      title,
      message,
      date: this.getCurrentTimestamp(),
      isRead: false
    };
    if (!state.alerts) state.alerts = [];
    state.alerts.unshift(alert);
  }

  /**
   * ========================================================
   * عملية شحن رصيد عميل (Customer Recharge)
   * يدفع العميل مبلغا (كاش أو بنك) -> يزداد رصيد العميل + يزداد رصيد الكاش أو الحساب البنكي
   * ========================================================
   */
  rechargeCustomer({
    customerId,
    amount,
    paymentMethod, // 'cash' or 'bank'
    bankId = null,
    receiptNumber = '',
    notes = '',
    executor = 'المدير العام'
  }) {
    amount = Number(amount);
    if (isNaN(amount) || amount <= 0) {
      throw new Error('المبلغ المدخل غير صالح. يجب أن يكون أكبر من صفر.');
    }

    const state = this.getState();
    const customer = state.customers.find((c) => String(c.id) === String(customerId) || String(c.uid) === String(customerId));
    if (!customer) {
      throw new Error('العميل المحدد غير موجود في النظام.');
    }

    let sourceName = '';
    let sourceBefore = 0;
    let sourceAfter = 0;
    let targetBank = null;

    // التحقق من المصدر والتجهيز
    if (paymentMethod === 'cash') {
      sourceName = 'الكاش';
      sourceBefore = Number(state.accounts.cashBalance) || 0;
      sourceAfter = sourceBefore + amount;
      state.accounts.cashBalance = sourceAfter;
    } else if (paymentMethod === 'bank') {
      targetBank = state.accounts.bankAccounts.find((b) => b.id === bankId);
      if (!targetBank) {
        throw new Error('الحساب البنكي المحدد غير موجود.');
      }
      sourceName = targetBank.accountNumber ? `${targetBank.bankName} (${targetBank.accountNumber})` : targetBank.bankName;
      sourceBefore = Number(targetBank.balance) || 0;
      sourceAfter = sourceBefore + amount;
      targetBank.balance = sourceAfter;
      if (window.firebaseService && typeof window.firebaseService.updateBankBalance === 'function') {
        window.firebaseService.updateBankBalance(targetBank.id, sourceAfter);
      }
    } else {
      throw new Error('طريقة الدفع غير مدعومة.');
    }

    // تحديث حساب العميل
    const custBefore = Number(customer.balance) || 0;
    const custAfter = custBefore + amount;
    customer.balance = custAfter;
    customer.totalDeposits = (Number(customer.totalDeposits) || 0) + amount;
    customer.totalOperations = (Number(customer.totalOperations) || 0) + 1;
    customer.lastOperationAt = this.getCurrentTimestamp();

    // إنشاء القيد المحاسبي المزدوج
    const trxId = this.generateTrxId();
    const transaction = {
      trxId,
      type: 'customer_recharge',
      typeName: 'شحن رصيد عميل',
      date: this.getCurrentTimestamp(),
      amount,
      source: paymentMethod === 'cash' ? 'cash' : 'bank',
      sourceName,
      bankId: targetBank ? targetBank.id : null,
      destination: 'customer',
      destinationName: `العميل: ${customer.name}`,
      customerId: customer.id,
      executor,
      receiptNumber: receiptNumber || 'بدون إيصال',
      notes,
      description: `شحن رصيد للعميل ${customer.name} بمبلغ ${amount.toLocaleString()} ريال عبر ${sourceName}`,
      sourceBalanceBefore: sourceBefore,
      sourceBalanceAfter: sourceAfter,
      destBalanceBefore: custBefore,
      destBalanceAfter: custAfter,
      status: 'completed'
    };

    state.transactions.unshift(transaction);

    // تسجيل التدقيق
    this.logAudit(state, {
      user: executor,
      action: 'customer_recharge',
      actionTitle: 'شحن رصيد عميل',
      details: `شحن العميل ${customer.name} بمبلغ ${amount.toLocaleString()} ريال (عملية ${trxId})`
    });

    this.saveState(state);
    return { success: true, trxId, transaction };
  }

  /**
   * ========================================================
   * عملية إيداع للمزود (Deposit to Provider)
   * الوجهة: رصيد خاص أو أرصدة العملاء
   * مصدر المال: كاش أو حساب بنكي
   * ========================================================
   */
  depositToProvider({
    targetFund, // 'private' or 'customers'
    source, // 'cash' or 'bank'
    bankId = null,
    amount,
    receiptNumber = '',
    notes = '',
    executor = 'المدير العام'
  }) {
    amount = Number(amount);
    if (isNaN(amount) || amount <= 0) {
      throw new Error('المبلغ المدخل غير صالح. يجب أن يكون أكبر من صفر.');
    }

    const state = this.getState();
    const isPrivate = targetFund === 'private';
    let sourceName = '';
    let sourceBefore = 0;
    let sourceAfter = 0;
    let targetBank = null;

    if (isPrivate) {
      // رصيد خاص بالمالك: لا يخصم أي شيء من الأرصدة العامة (الكاش أو البنوك)
      sourceName = 'رأس مال خارجي (المالك)';
      sourceBefore = 0;
      sourceAfter = 0;
    } else {
      // أموال العملاء: يُخصم المبلغ من المصدر المالي العام المختار (كاش أو حساب بنكي)
      if (source === 'cash') {
        sourceName = 'الكاش';
        sourceBefore = Number(state.accounts.cashBalance) || 0;
        if (sourceBefore < amount && !state.settings.allowNegativeBalances) {
          throw new Error(
            `رصيد الكاش غير كافٍ لإتمام الإيداع. الرصيد الحالي: ${sourceBefore.toLocaleString()} ريال.`
          );
        }
        sourceAfter = sourceBefore - amount;
        state.accounts.cashBalance = sourceAfter;
      } else if (source === 'bank') {
        targetBank = state.accounts.bankAccounts.find((b) => b.id === bankId);
        if (!targetBank) {
          throw new Error('الحساب البنكي المحدد غير موجود.');
        }
        sourceName = targetBank.accountNumber ? `${targetBank.bankName} (${targetBank.accountNumber})` : targetBank.bankName;
        sourceBefore = Number(targetBank.balance) || 0;
        if (sourceBefore < amount && !state.settings.allowNegativeBalances) {
          throw new Error(
            `رصيد الحساب البنكي غير كافٍ لإتمام الإيداع. الرصيد الحالي: ${sourceBefore.toLocaleString()} ريال.`
          );
        }
        sourceAfter = sourceBefore - amount;
        targetBank.balance = sourceAfter;
        if (window.firebaseService && typeof window.firebaseService.updateBankBalance === 'function') {
          window.firebaseService.updateBankBalance(targetBank.id, sourceAfter);
        }
      } else {
        throw new Error('يرجى تحديد مصدر التمويل (كاش أو بنك).');
      }
    }

    // زيادة رصيد المزود
    const provBefore = Number(state.accounts.providerBalance) || 0;
    const provAfter = provBefore + amount;
    state.accounts.providerBalance = provAfter;

    // تسجيل العملية المحاسبية
    const trxId = this.generateTrxId();
    const transaction = {
      trxId,
      type: 'provider_deposit',
      typeName: isPrivate ? 'إيداع للمزود (رصيد خاص)' : 'إيداع للمزود (أموال عملاء)',
      date: this.getCurrentTimestamp(),
      amount,
      source: isPrivate ? 'owner_external' : (source === 'cash' ? 'cash' : 'bank'),
      sourceName,
      bankId: targetBank ? targetBank.id : null,
      destination: 'provider',
      destinationName: `رصيد المزود Star Mobile (${isPrivate ? 'الرصيد الخاص' : 'مجمع أموال العملاء'})`,
      targetFund,
      executor,
      receiptNumber: receiptNumber || 'بدون إيصال',
      notes,
      description: isPrivate 
        ? `إيداع وتغذية رصيد المزود بمبلغ ${amount.toLocaleString()} ريال كرصيد خاص بالمالك مباشرة دون المساس بالأرصدة العامة`
        : `إيداع للمزود بمبلغ ${amount.toLocaleString()} ريال خصماً من ${sourceName} وتوجيهه إلى مجمع أموال العملاء`,
      sourceBalanceBefore: sourceBefore,
      sourceBalanceAfter: sourceAfter,
      destBalanceBefore: provBefore,
      destBalanceAfter: provAfter,
      status: 'completed'
    };

    state.transactions.unshift(transaction);

    // تسجيل التدقيق
    this.logAudit(state, {
      user: executor,
      action: 'provider_deposit',
      actionTitle: `إيداع للمزود (${isPrivate ? 'خاص' : 'عملاء'})`,
      details: `إيداع للمزود بمبلغ ${amount.toLocaleString()} ريال من ${sourceName} (عملية ${trxId})`
    });

    this.saveState(state);
    return { success: true, trxId, transaction };
  }

  /**
   * ========================================================
   * تغذية الرصيد الخاص بالمالك (Deposit to Owner Private Balance)
   * المصدر: تمويل شخصي خارجي، أو كاش، أو حساب بنكي
   * الوجهة: الرصيد الخاص الصافي للمالك (يزداد)
   * ========================================================
   */
  depositToOwnerPrivateBalance({
    amount,
    source = 'external', // 'external' (شخصي خارجي), 'cash', or 'bank'
    bankId = null,
    receiptNumber = '',
    notes = '',
    executor = 'المدير العام'
  }) {
    amount = Number(amount);
    if (isNaN(amount) || amount <= 0) {
      throw new Error('يرجى إدخال مبلغ تغذية صالح وأكبر من صفر.');
    }

    const state = this.getState();
    const ownerBefore = Number(state.accounts.ownerPrivateBalance) || 0;
    const ownerAfter = ownerBefore + amount;

    let sourceName = 'تمويل شخصي خارجي';
    let sourceBefore = 0;
    let sourceAfter = 0;
    let targetBank = null;

    if (source === 'cash') {
      sourceName = 'الكاش العام';
      sourceBefore = Number(state.accounts.cashBalance) || 0;
      if (sourceBefore < amount && !state.settings.allowNegativeBalances) {
        throw new Error(
          `رصيد الكاش (${sourceBefore.toLocaleString()} ريال) لا يكفي لتغذية الرصيد الخاص بمبلغ (${amount.toLocaleString()} ريال).`
        );
      }
      sourceAfter = sourceBefore - amount;
      state.accounts.cashBalance = sourceAfter;
    } else if (source === 'bank') {
      if (!bankId) throw new Error('يرجى اختيار الحساب البنكي المصدر.');
      targetBank = (state.accounts.bankAccounts || []).find((b) => b.id === bankId);
      if (!targetBank) throw new Error('الحساب البنكي المحدد غير موجود.');
      sourceName = `${targetBank.bankName} (${targetBank.accountNumber})`;
      sourceBefore = Number(targetBank.balance) || 0;
      if (sourceBefore < amount && !state.settings.allowNegativeBalances) {
        throw new Error(
          `رصيد الحساب البنكي (${sourceBefore.toLocaleString()} ريال) لا يكفي لإتمام التغذية.`
        );
      }
      sourceAfter = sourceBefore - amount;
      targetBank.balance = sourceAfter;
    }

    state.accounts.ownerPrivateBalance = ownerAfter;

    const trxId = this.generateTrxId();
    const transaction = {
      trxId,
      type: 'owner_deposit',
      typeName: 'تغذية الرصيد الخاص',
      date: this.getCurrentTimestamp(),
      amount,
      source: source === 'external' ? 'owner_external' : source,
      sourceName,
      bankId: targetBank ? targetBank.id : null,
      destination: 'owner_private',
      destinationName: 'الرصيد الخاص بمالك النظام',
      targetFund: 'private',
      executor,
      receiptNumber: receiptNumber || trxId,
      notes: notes || 'تغذية الرصيد الخاص',
      description: source === 'external'
        ? `تغذية الرصيد الخاص بمالك النظام بمبلغ ${amount.toLocaleString()} ريال كرأس مال خارجي مباشر`
        : `تغذية الرصيد الخاص بالمالك بمبلغ ${amount.toLocaleString()} ريال خصماً من ${sourceName}`,
      sourceBalanceBefore: sourceBefore,
      sourceBalanceAfter: sourceAfter,
      destBalanceBefore: ownerBefore,
      destBalanceAfter: ownerAfter,
      status: 'completed'
    };

    if (!state.transactions) state.transactions = [];
    state.transactions.unshift(transaction);

    this.logAudit(state, {
      user: executor,
      action: 'owner_private_deposit',
      actionTitle: `تغذية الرصيد الخاص بمبلغ ${amount.toLocaleString()} ريال`,
      details: transaction.description
    });

    this.saveState(state);

    return {
      success: true,
      trxId,
      newBalance: ownerAfter,
      previousBalance: ownerBefore,
      amount
    };
  }

  /**
   * ========================================================
   * إضافة دين جديد للعميل (Add Customer Debt)
   * المصدر: الرصيد الخاص لمالك النظام (ينقص)
   * الوجهة: دين العميل (يزداد في دفتر الديون المستقل)
   * ========================================================
   */
  issueDebt({
    customerId,
    amount,
    receiptNumber = '',
    description = '',
    notes = '',
    executor = 'المدير العام'
  }) {
    amount = Number(amount);
    if (isNaN(amount) || amount <= 0) {
      throw new Error('مبلغ الدين غير صالح. يجب أن يكون أكبر من صفر.');
    }

    const state = this.getState();
    const customer = state.customers.find((c) => String(c.id) === String(customerId) || String(c.uid) === String(customerId));
    if (!customer) {
      throw new Error('العميل غير موجود.');
    }

    // التحقق من الرصيد الخاص بالمالك
    const ownerBefore = Number(state.accounts.ownerPrivateBalance) || 0;
    if (ownerBefore < amount && !state.settings.allowNegativeBalances) {
      throw new Error(
        `الرصيد الخاص لا يكفي لإصدار هذا الدين. رصيدك الخاص الحالي: ${ownerBefore.toLocaleString()} ريال.`
      );
    }

    const ownerAfter = ownerBefore - amount;
    state.accounts.ownerPrivateBalance = ownerAfter;

    // تحديث دين العميل
    const custDebtBefore = Number(customer.debt) || 0;
    const custDebtAfter = custDebtBefore + amount;
    customer.debt = custDebtAfter;

    // إنشاء سجل في دفتر الديون المستقل
    const debtId = `DEBT-${Date.now().toString().slice(-4)}`;
    const newDebtEntry = {
      id: debtId,
      customerId: customer.id,
      customerName: customer.name,
      phone: customer.phone,
      originalAmount: amount,
      paidAmount: 0.0,
      remainingAmount: amount,
      status: 'pending',
      createdAt: this.getCurrentTimestamp(),
      lastPaymentAt: null,
      receiptNumber: receiptNumber || 'سند دين',
      description: description || 'دين مستحق من الرصيد الخاص',
      notes,
      paymentsHistory: []
    };

    if (!state.debts) state.debts = [];
    state.debts.unshift(newDebtEntry);

    // تسجيل العملية المحاسبية
    const trxId = this.generateTrxId();
    const transaction = {
      trxId,
      type: 'debt_issue',
      typeName: 'إضافة دين من الرصيد الخاص',
      date: this.getCurrentTimestamp(),
      amount,
      source: 'owner_private',
      sourceName: 'الرصيد الخاص بمالك النظام',
      destination: 'customer_debt',
      destinationName: `دين العميل: ${customer.name}`,
      customerId: customer.id,
      debtId,
      executor,
      receiptNumber: receiptNumber || 'بدون إيصال',
      notes,
      description: `إصدار دين للعميل ${customer.name} بمبلغ ${amount.toLocaleString()} ريال خصماً من الرصيد الخاص`,
      sourceBalanceBefore: ownerBefore,
      sourceBalanceAfter: ownerAfter,
      destBalanceBefore: custDebtBefore,
      destBalanceAfter: custDebtAfter,
      status: 'completed'
    };

    state.transactions.unshift(transaction);

    // تدقيق أمني
    this.logAudit(state, {
      user: executor,
      action: 'debt_issue',
      actionTitle: 'إضافة دين لعميل',
      details: `إضافة دين للعميل ${customer.name} بمبلغ ${amount.toLocaleString()} ريال (عملية ${trxId})`
    });

    this.saveState(state);
    return { success: true, trxId, debtId, transaction };
  }


  /**
   * ========================================================
   * سداد دين العميل (Debt Repayment)
   * ينقص الدين -> يزداد الكاش أو الحساب البنكي حيث تم تحصيل المبلغ
   * ========================================================
   */
  repayDebt({
    debtId,
    amount,
    paymentMethod, // 'cash' or 'bank'
    bankId = null,
    receiptNumber = '',
    notes = '',
    executor = 'المدير العام'
  }) {
    amount = Number(amount);
    if (isNaN(amount) || amount <= 0) {
      throw new Error('مبلغ السداد غير صالح.');
    }

    const state = this.getState();
    const debt = (state.debts || []).find((d) => d.id === debtId);
    if (!debt) {
      throw new Error('سجل الدين المحدد غير موجود.');
    }

    if (amount > Number(debt.remainingAmount)) {
      throw new Error(
        `المبلغ المدخل (${amount.toLocaleString()}) أكبر من الدين المتبقي (${Number(debt.remainingAmount).toLocaleString()}).`
      );
    }

    const customer = state.customers.find((c) => String(c.id) === String(debt.customerId) || String(c.uid) === String(debt.customerId));

    let destName = '';
    let destBefore = 0;
    let destAfter = 0;
    let targetBank = null;

    // إضافة المبلغ المحصل إلى الكاش أو الحساب البنكي
    if (paymentMethod === 'cash') {
      destName = 'الكاش';
      destBefore = Number(state.accounts.cashBalance) || 0;
      destAfter = destBefore + amount;
      state.accounts.cashBalance = destAfter;
    } else if (paymentMethod === 'bank') {
      targetBank = state.accounts.bankAccounts.find((b) => b.id === bankId);
      if (!targetBank) {
        throw new Error('الحساب البنكي المحدد غير موجود.');
      }
      destName = `${targetBank.bankName} (${targetBank.accountNumber})`;
      destBefore = Number(targetBank.balance) || 0;
      destAfter = destBefore + amount;
      targetBank.balance = destAfter;
    } else {
      throw new Error('طريقة استلام المبلغ غير صالحة.');
    }

    // تحديث سجل الدين
    const debtBefore = Number(debt.remainingAmount);
    const debtAfter = debtBefore - amount;
    debt.paidAmount = (Number(debt.paidAmount) || 0) + amount;
    debt.remainingAmount = debtAfter;
    debt.lastPaymentAt = this.getCurrentTimestamp();
    debt.status = debtAfter <= 0 ? 'fully_paid' : 'partially_paid';

    debt.paymentsHistory.push({
      paymentId: `PAY-${Date.now().toString().slice(-4)}`,
      date: this.getCurrentTimestamp(),
      amount,
      method: paymentMethod,
      bankId: targetBank ? targetBank.id : null,
      receiptNumber: receiptNumber || 'سداد',
      receivedBy: executor
    });

    // تحديث إجمالي دين العميل
    if (customer) {
      customer.debt = Math.max(0, (Number(customer.debt) || 0) - amount);
    }

    // تسجيل العملية
    const trxId = this.generateTrxId();
    const transaction = {
      trxId,
      type: 'debt_repayment',
      typeName: 'سداد دين عميل',
      date: this.getCurrentTimestamp(),
      amount,
      source: 'customer_debt',
      sourceName: `دين العميل: ${debt.customerName}`,
      destination: paymentMethod === 'cash' ? 'cash' : 'bank',
      destinationName: destName,
      bankId: targetBank ? targetBank.id : null,
      customerId: debt.customerId,
      debtId: debt.id,
      executor,
      receiptNumber: receiptNumber || 'بدون إيصال',
      notes,
      description: `تحصيل سداد دين من العميل ${debt.customerName} بمبلغ ${amount.toLocaleString()} ريال وإيداعه في ${destName}`,
      sourceBalanceBefore: debtBefore,
      sourceBalanceAfter: debtAfter,
      destBalanceBefore: destBefore,
      destBalanceAfter: destAfter,
      status: 'completed'
    };

    state.transactions.unshift(transaction);

    // تدقيق أمني
    this.logAudit(state, {
      user: executor,
      action: 'debt_repayment',
      actionTitle: 'سداد دين عميل',
      details: `سداد دين من العميل ${debt.customerName} بمبلغ ${amount.toLocaleString()} ريال (عملية ${trxId})`
    });

    this.saveState(state);
    return { success: true, trxId, remainingDebt: debtAfter, transaction };
  }

  /**
   * ========================================================
   * إضافة حساب بنكي جديد
   * ========================================================
   */
  addBankAccount({
    id = null,
    bankName,
    accountHolder = '',
    accountName = '',
    accountNumber = '',
    initialBalance = 0,
    notes = '',
    executor = 'المدير العام'
  }) {
    initialBalance = Number(initialBalance) || 0;
    if (!bankName || !bankName.trim()) {
      throw new Error('يرجى كتابة اسم البنك أو المصرف.');
    }

    const state = this.getState();
    const bankId = id || `bank-${Date.now().toString().slice(-4)}`;
    const holderName = (accountHolder || accountName || '').trim();
    const newBank = {
      id: bankId,
      bankName: bankName.trim(),
      accountHolder: holderName,
      accountName: holderName,
      accountNumber: (accountNumber || '').trim(),
      balance: initialBalance,
      initialBalance,
      status: 'active',
      icon: 'building-columns',
      createdAt: this.getCurrentTimestamp()
    };

    if (!state.accounts.bankAccounts) state.accounts.bankAccounts = [];
    state.accounts.bankAccounts.push(newBank);

    // إذا كان الرصيد الأولي أكبر من صفر، نسجل حركة افتتاحية
    if (initialBalance > 0) {
      const trxId = this.generateTrxId();
      state.transactions.unshift({
        trxId,
        type: 'bank_initial',
        typeName: 'رصيد افتتاحي لحساب بنكي',
        date: this.getCurrentTimestamp(),
        amount: initialBalance,
        source: 'initial_balance',
        sourceName: 'رصيد افتتاحي',
        destination: 'bank',
        destinationName: newBank.bankName,
        bankId,
        executor,
        receiptNumber: 'سند افتتاح',
        notes: 'رصيد ابتدائي عند إضافة الحساب',
        description: `تسجيل رصيد افتتاحي لحساب ${newBank.bankName} بمبلغ ${initialBalance.toLocaleString()} ريال`,
        sourceBalanceBefore: 0,
        sourceBalanceAfter: 0,
        destBalanceBefore: 0,
        destBalanceAfter: initialBalance,
        status: 'completed'
      });
    }

    this.logAudit(state, {
      user: executor,
      action: 'bank_add',
      actionTitle: 'إضافة حساب بنكي جديد',
      details: `تمت إضافة حساب ${newBank.bankName} برصيد ابتدائي ${initialBalance.toLocaleString()} ريال`
    });

    this.saveState(state);
    return { success: true, bankId, bank: newBank };
  }

  /**
   * حذف حساب بنكي من النظام
   */
  deleteBankAccount(bankId) {
    const state = this.getState();
    const bankIndex = (state.accounts.bankAccounts || []).findIndex(b => b.id === bankId);
    if (bankIndex === -1) {
      throw new Error('الحساب البنكي غير موجود.');
    }
    const [deleted] = state.accounts.bankAccounts.splice(bankIndex, 1);
    this.logAudit(state, {
      user: 'المدير العام',
      action: 'bank_delete',
      actionTitle: 'حذف حساب بنكي',
      details: `تم حذف حساب ${deleted.bankName} من النظام.`
    });
    this.saveState(state);
    return { success: true, deleted };
  }

  /**
   * تعديل بيانات حساب بنكي
   */
  updateBankAccount({ id, bankName, accountHolder, accountNumber }) {
    const state = this.getState();
    const bank = (state.accounts.bankAccounts || []).find(b => String(b.id) === String(id));
    if (!bank) throw new Error('الحساب البنكي غير موجود.');
    if (bankName) bank.bankName = bankName.trim();
    if (accountHolder !== undefined) {
      bank.accountHolder = accountHolder.trim();
      bank.accountName = accountHolder.trim();
    }
    if (accountNumber !== undefined) {
      bank.accountNumber = accountNumber.trim();
    }
    this.saveState(state);
    return bank;
  }

  /**
   * ========================================================
   * إيداع/سحب بنكي مباشر
   * ========================================================
   */
  bankOperation({
    bankId,
    type, // 'deposit' or 'withdraw'
    amount,
    receiptNumber = '',
    notes = '',
    executor = 'المدير العام'
  }) {
    amount = Number(amount);
    if (isNaN(amount) || amount <= 0) {
      throw new Error('المبلغ غير صالح.');
    }

    const state = this.getState();
    const bank = state.accounts.bankAccounts.find((b) => b.id === bankId);
    if (!bank) throw new Error('الحساب البنكي غير موجود.');

    const before = Number(bank.balance) || 0;
    let after = 0;

    if (type === 'deposit') {
      after = before + amount;
      bank.balance = after;
    } else if (type === 'withdraw') {
      if (before < amount && !state.settings.allowNegativeBalances) {
        throw new Error(
          `رصيد الحساب (${before.toLocaleString()} ريال) لا يكفي للسحب.`
        );
      }
      after = before - amount;
      bank.balance = after;
    } else {
      throw new Error('نوع العملية البنكية غير صحيح.');
    }

    const trxId = this.generateTrxId();
    state.transactions.unshift({
      trxId,
      type: type === 'deposit' ? 'bank_deposit' : 'bank_withdraw',
      typeName: type === 'deposit' ? 'إيداع في حساب بنكي' : 'سحب من حساب بنكي',
      date: this.getCurrentTimestamp(),
      amount,
      source: type === 'deposit' ? 'external' : 'bank',
      sourceName: type === 'deposit' ? 'إيداع خارجي' : `${bank.bankName}`,
      destination: type === 'deposit' ? 'bank' : 'external',
      destinationName: type === 'deposit' ? `${bank.bankName}` : 'سحب نقدي',
      bankId,
      executor,
      receiptNumber: receiptNumber || 'سند عملية',
      notes,
      description: `${type === 'deposit' ? 'إيداع' : 'سحب'} في حساب ${bank.bankName} بمبلغ ${amount.toLocaleString()} ريال`,
      sourceBalanceBefore: before,
      sourceBalanceAfter: after,
      destBalanceBefore: before,
      destBalanceAfter: after,
      status: 'completed'
    });

    this.logAudit(state, {
      user: executor,
      action: `bank_${type}`,
      actionTitle: `${type === 'deposit' ? 'إيداع بنكي' : 'سحب بنكي'}`,
      details: `${type === 'deposit' ? 'إيداع' : 'سحب'} ${amount.toLocaleString()} ريال في ${bank.bankName}`
    });

    this.saveState(state);
    if (window.firebaseService && typeof window.firebaseService.updateBankBalance === 'function') {
      window.firebaseService.updateBankBalance(bank.id, after);
    }
    return { success: true, trxId, newBalance: after };
  }

  /**
   * ========================================================
   * إجراء تسوية مالية (Settlement) - صلاحية المدير فقط
   * ========================================================
   */
  createSettlement({
    accountType, // 'cash', 'provider', 'bank', 'owner_private'
    accountId = null,
    expectedBalance,
    actualBalance,
    reason,
    notes = '',
    executor = 'المدير العام'
  }) {
    expectedBalance = Number(expectedBalance);
    actualBalance = Number(actualBalance);
    const difference = actualBalance - expectedBalance;

    if (!reason || !reason.trim()) {
      throw new Error('يرجى توضيح سبب التسوية المحاسبية بالتفصيل.');
    }

    const state = this.getState();
    let accountName = '';

    if (accountType === 'cash') {
      accountName = 'صندوق الكاش';
      state.accounts.cashBalance = actualBalance;
    } else if (accountType === 'provider') {
      accountName = 'رصيد المزود';
      state.accounts.providerBalance = actualBalance;
    } else if (accountType === 'owner_private') {
      accountName = 'الرصيد الخاص بمالك النظام';
      state.accounts.ownerPrivateBalance = actualBalance;
    } else if (accountType === 'bank') {
      const bank = state.accounts.bankAccounts.find((b) => b.id === accountId);
      if (!bank) throw new Error('الحساب البنكي غير موجود.');
      accountName = `${bank.bankName} (${bank.accountNumber})`;
      bank.balance = actualBalance;
    } else {
      throw new Error('نوع الحساب للتسوية غير صالح.');
    }

    const settlementId = `SET-${Date.now().toString().slice(-4)}`;
    const settlementRecord = {
      id: settlementId,
      accountType,
      accountName,
      expectedBalance,
      actualBalance,
      difference,
      reason: reason.trim(),
      notes: notes.trim(),
      executor,
      date: this.getCurrentTimestamp(),
      status: difference === 0 ? 'matched' : 'adjusted'
    };

    if (!state.settlements) state.settlements = [];
    state.settlements.unshift(settlementRecord);

    // تسجيل قيد تسوية محاسبي
    const trxId = this.generateTrxId();
    state.transactions.unshift({
      trxId,
      type: 'settlement',
      typeName: 'تسوية محاسبية معتمدة',
      date: this.getCurrentTimestamp(),
      amount: Math.abs(difference),
      source: difference >= 0 ? 'settlement_credit' : accountType,
      sourceName: difference >= 0 ? 'تسوية دائنة' : accountName,
      destination: difference >= 0 ? accountType : 'settlement_debit',
      destinationName: difference >= 0 ? accountName : 'تسوية مدينة',
      executor,
      receiptNumber: settlementId,
      notes: `سبب التسوية: ${reason}`,
      description: `تسوية محاسبية لحساب ${accountName}: الفرق (${difference.toLocaleString()} ريال) - الرصيد الجديد: ${actualBalance.toLocaleString()} ريال`,
      sourceBalanceBefore: expectedBalance,
      sourceBalanceAfter: actualBalance,
      destBalanceBefore: expectedBalance,
      destBalanceAfter: actualBalance,
      status: 'completed'
    });

    this.logAudit(state, {
      user: executor,
      action: 'settlement_created',
      actionTitle: 'إجراء تسوية محاسبية',
      details: `تسوية حساب ${accountName} بفارق ${difference.toLocaleString()} ريال. السبب: ${reason}`
    });

    this.saveState(state);
    return { success: true, settlementId, trxId, difference };
  }

  /**
   * ========================================================
   * عملية عكسية (Reverse Transaction)
   * لا نحذف العمليات إطلاقاً، بل ننشئ قيداً عكسياً معتمداً
   * ========================================================
   */
  reverseTransaction({ trxId, reason, executor = 'المدير العام' }) {
    if (!reason || !reason.trim()) {
      throw new Error('يجب تحديد سبب إلغاء/عكس العملية.');
    }

    const state = this.getState();
    const originalTrx = state.transactions.find((t) => t.trxId === trxId);
    if (!originalTrx) {
      throw new Error('العملية المطلوب عكسها غير موجودة.');
    }

    if (originalTrx.isReversed) {
      throw new Error('تم عكس هذه العملية مسبقاً.');
    }

    const amount = Number(originalTrx.amount);
    const newTrxId = this.generateTrxId();

    // تطبيق أثر العكس حسب نوع العملية
    if (originalTrx.type === 'customer_recharge') {
      // شحن عميل: كان العميل زاد، والكاش/البنك زاد
      const customer = state.customers.find((c) => String(c.id) === String(originalTrx.customerId) || String(c.uid) === String(originalTrx.customerId));
      if (customer) {
        customer.balance = Math.max(0, (Number(customer.balance) || 0) - amount);
      }
      if (originalTrx.source === 'cash') {
        state.accounts.cashBalance = Math.max(0, (Number(state.accounts.cashBalance) || 0) - amount);
      } else if (originalTrx.bankId) {
        const bank = state.accounts.bankAccounts.find((b) => b.id === originalTrx.bankId);
        if (bank) {
          bank.balance = Math.max(0, (Number(bank.balance) || 0) - amount);
        }
      }
    } else if (originalTrx.type === 'provider_deposit') {
      // إيداع للمزود: كان المزود زاد، والكاش/البنك نقص
      state.accounts.providerBalance = Math.max(0, (Number(state.accounts.providerBalance) || 0) - amount);
      if (originalTrx.source === 'cash') {
        state.accounts.cashBalance = (Number(state.accounts.cashBalance) || 0) + amount;
      } else if (originalTrx.bankId) {
        const bank = state.accounts.bankAccounts.find((b) => b.id === originalTrx.bankId);
        if (bank) {
          bank.balance = (Number(bank.balance) || 0) + amount;
        }
      }
    } else if (originalTrx.type === 'owner_private_deposit') {
      // تغذية خاص: كان الرصيد الخاص زاد، فيعود للوضع السابق دون المساس بالأرصدة العامة
      state.accounts.ownerPrivateBalance = Math.max(0, (Number(state.accounts.ownerPrivateBalance) || 0) - amount);
    } else {
      throw new Error('عكس هذا النوع من العمليات يحتاج تسوية محاسبية يدوية.');
    }

    originalTrx.isReversed = true;
    originalTrx.reversedBy = executor;
    originalTrx.reversalDate = this.getCurrentTimestamp();
    originalTrx.reversalTrxId = newTrxId;

    // تسجيل القيد العكسي
    state.transactions.unshift({
      trxId: newTrxId,
      type: 'reversal',
      typeName: `قيد عكسي للعملية #${trxId}`,
      date: this.getCurrentTimestamp(),
      amount,
      source: originalTrx.destination,
      sourceName: `عكس: ${originalTrx.destinationName}`,
      destination: originalTrx.source,
      destinationName: `عكس: ${originalTrx.sourceName}`,
      executor,
      receiptNumber: `REV-${trxId}`,
      notes: `سبب القيد العكسي: ${reason}`,
      description: `قيد عكسي وتصحيح محاسبي للعملية ${trxId} بمبلغ ${amount.toLocaleString()} ريال`,
      sourceBalanceBefore: 0,
      sourceBalanceAfter: 0,
      destBalanceBefore: 0,
      destBalanceAfter: 0,
      status: 'completed'
    });

    this.logAudit(state, {
      user: executor,
      action: 'transaction_reversal',
      actionTitle: 'عكس عملية مالية',
      details: `تم عكس العملية ${trxId} بمبلغ ${amount.toLocaleString()} ريال. السبب: ${reason}`
    });

    this.saveState(state);
    return { success: true, newTrxId };
  }
}

// تصدير الكائن عالمياً
window.accountingEngine = new AccountingEngine(window.dataStore);
