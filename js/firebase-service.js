/**
 * firebase-service.js - خدمة استيراد ومزامنة أرصدة العملاء والعمليات الحقيقية من Firebase Firestore
 * تطبيق القحوم للسداد الإلكتروني
 */

class FirebaseService {
  constructor(engine) {
    this.engine = engine;
    this.projectId = 'al-qahoum';
    this.apiKey = 'AIzaSyDGni5MZHZTzmenWIL5qJQf-eJym86l6ec';
    this.baseUrl = `https://firestore.googleapis.com/v1/projects/${this.projectId}/databases/(default)/documents`;
    this.ownerUid = 'M0ft83L9UoOQROAMmAKQZ1Vofc43';
    this.ownerPhone = '771042329';
  }

  /**
   * جلب بيانات العملاء الحقيقيين من كولكشن users
   */
  async fetchCustomers() {
    try {
      const url = `${this.baseUrl}/users?key=${this.apiKey}`;
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP Error ${response.status}`);
      }
      const data = await response.json();
      const docs = data.documents || [];
      const customers = [];

      docs.forEach(doc => {
        const f = doc.fields || {};
        const uid = doc.name.split('/').pop();
        const name = f.name?.stringValue || f.fullName?.stringValue || 'عميل بدون اسم';
        const phone = (f.phoneNumber?.stringValue || f.phone?.stringValue || '').trim();
        const accountNumber = (f.accountNumber?.stringValue || f.clientNumber?.stringValue || '').trim();
        const balance = Number(f.balance?.doubleValue ?? f.balance?.integerValue ?? 0);
        const email = f.email?.stringValue || '';
        const rawDate = f.createdAt?.timestampValue || doc.createTime;
        const createdAt = rawDate ? new Date(rawDate).toISOString().split('T')[0] : '2026-01-01';

        const fcmToken = (f.fcmToken?.stringValue || '').trim();

        // استبعاد حساب مالك التطبيق 771042329 نهائياً من قائمة العملاء وربط رصيده بالرصيد الخاص
        if (phone === '771042329' || accountNumber === '771042329') {
          this.ownerUid = uid;
          this.ownerName = name;
          const state = this.engine.getState();
          state.accounts.ownerPrivateBalance = balance;
          state.accounts.ownerUid = uid;
          state.accounts.ownerName = name;
          state.accounts.ownerPhone = phone;
          state.accounts.ownerFcmToken = fcmToken;
          this.engine.saveState(state);
          return; // لا يحسب نهائياً مع العملاء
        }

        customers.push({
          id: uid,
          uid: uid,
          name: name.trim(),
          fullName: name.trim(),
          phone: phone,
          accountNumber: accountNumber,
          fcmToken: fcmToken,
          balance: balance,
          debt: 0.0,
          totalDeposits: balance,
          totalRecharge: 0.0,
          totalOperations: 0,
          lastOperationAt: '',
          createdAt: createdAt,
          status: 'active',
          email: email,
          notes: `حساب مستخدم معتمد في التطبيق - رقم الحساب: ${accountNumber || phone}`
        });
      });

      return customers;
    } catch (e) {
      console.error('Error fetching customers from Firebase:', e);
      return [];
    }
  }

  _toFirestoreValue(val) {
    if (val === null || val === undefined) return { nullValue: null };
    if (typeof val === 'boolean') return { booleanValue: val };
    if (typeof val === 'number') {
      return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
    }
    if (typeof val === 'string') return { stringValue: val };
    if (Array.isArray(val)) {
      return { arrayValue: { values: val.map(v => this._toFirestoreValue(v)) } };
    }
    if (typeof val === 'object') {
      const fields = {};
      for (const k of Object.keys(val)) {
        fields[k] = this._toFirestoreValue(val[k]);
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(val) };
  }

  _fromFirestoreValue(val) {
    if (!val) return null;
    if (val.stringValue !== undefined) return val.stringValue;
    if (val.doubleValue !== undefined) return Number(val.doubleValue);
    if (val.integerValue !== undefined) return Number(val.integerValue);
    if (val.booleanValue !== undefined) return val.booleanValue;
    if (val.timestampValue !== undefined) return val.timestampValue;
    if (val.nullValue !== undefined) return null;
    if (val.arrayValue) {
      return (val.arrayValue.values || []).map(v => this._fromFirestoreValue(v));
    }
    if (val.mapValue) {
      const res = {};
      const fields = val.mapValue.fields || {};
      for (const k of Object.keys(fields)) {
        res[k] = this._fromFirestoreValue(fields[k]);
      }
      return res;
    }
    return null;
  }

  /**
   * إضافة عملية جديدة إلى مستند العمليات الموحد users/{uid}/transactions/history
   */
  async appendTransactionToHistory(uid, newRecord) {
    try {
      const historyUrl = `${this.baseUrl}/users/${uid}/transactions/history?key=${this.apiKey}`;
      const res = await fetch(historyUrl);
      let list = [];
      if (res.ok) {
        const json = await res.json();
        const rawValues = json.fields?.list?.arrayValue?.values || [];
        list = rawValues.map(v => this._fromFirestoreValue(v)).filter(Boolean);
      }
      // إدراج الحركة الجديدة في أول المصفوفة (الأحدث)
      list.unshift(newRecord);
      if (list.length > 2000) {
        list = list.slice(0, 2000);
      }
      const payload = JSON.stringify({
        fields: {
          totalCount: { integerValue: String(list.length) },
          lastUpdated: { timestampValue: new Date().toISOString() },
          list: this._toFirestoreValue(list)
        }
      });
      await fetch(historyUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: payload
      });
    } catch (e) {
      console.warn('Failed to append transaction to history document:', e);
    }
  }

  /**
   * جلب حركات وعمليات عميل محدد مباشرة من فايربيس بدون أي كاش نهائياً
   * يعتمد أساساً على المستند الموحد users/{uid}/transactions/history (قراءة واحدة فقط لـ 2000 عملية)
   */
  async fetchCustomerTransactionsDirect(customerId, accountNumber = null) {
    try {
      const state = this.engine.getState();
      const customer = (state.customers || []).find(
        c => String(c.id) === String(customerId) || String(c.uid) === String(customerId) || (accountNumber && String(c.accountNumber) === String(accountNumber))
      );
      const uid = customer?.uid || customer?.id || customerId;
      const accNum = accountNumber || customer?.accountNumber || '';

      // 1. جلب بيانات العميل الحية من users/{uid} للتأكد من رصيده المباشر
      let liveCustomer = customer ? { ...customer } : { id: uid, uid: uid, name: 'عميل', balance: 0, debt: 0 };
      try {
        const userUrl = `${this.baseUrl}/users/${uid}?key=${this.apiKey}`;
        const userRes = await fetch(userUrl);
        if (userRes.ok) {
          const userDoc = await userRes.json();
          const uf = userDoc.fields || {};
          liveCustomer.name = uf.name?.stringValue || uf.fullName?.stringValue || liveCustomer.name;
          liveCustomer.phone = uf.phone?.stringValue || uf.phoneNumber?.stringValue || liveCustomer.phone;
          liveCustomer.accountNumber = uf.accountNumber?.stringValue || uf.clientNumber?.stringValue || liveCustomer.accountNumber;
          liveCustomer.balance = Number(uf.balance?.doubleValue ?? uf.balance?.integerValue ?? uf.balance?.stringValue ?? liveCustomer.balance ?? 0);
          liveCustomer.debt = Number(uf.debt?.doubleValue ?? uf.debt?.integerValue ?? uf.debt?.stringValue ?? liveCustomer.debt ?? 0);
          liveCustomer.status = uf.status?.stringValue || liveCustomer.status || 'active';
        }
      } catch (e) {
        console.warn('Could not fetch live customer doc:', e);
      }

      const transactions = [];
      const seenIds = new Set();

      // 2. القراءة السريعة والموفرة من المستند الموحد users/{uid}/transactions/history
      try {
        const historyUrl = `${this.baseUrl}/users/${uid}/transactions/history?key=${this.apiKey}`;
        const hRes = await fetch(historyUrl);
        if (hRes.ok) {
          const hData = await hRes.json();
          const rawItems = hData.fields?.list?.arrayValue?.values || [];
          rawItems.forEach(itemVal => {
            const item = this._fromFirestoreValue(itemVal);
            if (!item) return;
            const docId = item.id || item.transactionId || item.transid || '';
            if (seenIds.has(docId)) return;
            seenIds.add(docId);

            const amount = Number(item.amount || 0);
            const prevBal = Number(item.previousBalance || 0);
            const newBal = Number(item.newBalance || 0);
            const typeName = item.transactionType || item.operationType || 'عملية مستخدم';
            const isDebit = (prevBal > newBal) || typeName.includes('سحب') || typeName.includes('سداد') || typeName.includes('تسديد') || typeName.includes('شراء') || typeName.includes('تحويل إلى') || (amount < 0);
            const isCredit = (newBal > prevBal) || typeName.includes('شحن') || typeName.includes('إيداع') || typeName.includes('تغذية');

            transactions.push({
              trxId: item.transactionId || docId,
              id: docId,
              type: isDebit ? 'customer_withdraw' : (isCredit ? 'customer_deposit' : 'customer_operation'),
              typeName: typeName,
              date: item.date ? new Date(item.date).toLocaleString('ar-YE') : '',
              rawDate: item.date,
              amount: Math.abs(amount),
              direction: isDebit ? 'debit' : 'credit',
              source: 'customer',
              sourceName: liveCustomer.name,
              customerId: uid,
              accountNumber: accNum || liveCustomer.accountNumber,
              destination: 'service',
              destinationName: item.notes || item.network || typeName,
              receiptNumber: item.transactionId || item.cardNumber || item.targetPhone || docId,
              cardNumber: item.cardNumber || '',
              network: item.network || '',
              category: item.category || '',
              targetPhone: item.targetPhone || '',
              notes: item.notes || '',
              description: `${typeName} ${item.notes ? `(${item.notes})` : ''} بمبلغ ${Math.abs(amount).toLocaleString()} ريال`,
              sourceBalanceBefore: prevBal,
              sourceBalanceAfter: newBal,
              status: item.status || 'completed'
            });
          });
        }
      } catch (hErr) {
        console.warn('Error reading history document, falling back:', hErr);
      }

      // 3. Fallback عبر جلب الحركات الفردية إن لم يكن المستند الموحد جاهزاً بعد
      if (transactions.length === 0) {
        try {
          let pageToken = '';
          let pageCount = 0;
          do {
            pageCount++;
            let txUrl = `${this.baseUrl}/users/${uid}/transactions?pageSize=300&key=${this.apiKey}`;
            if (pageToken) txUrl += `&pageToken=${encodeURIComponent(pageToken)}`;
            const txRes = await fetch(txUrl);
            if (!txRes.ok) break;

            const txData = await txRes.json();
            const docs = txData.documents || [];

            docs.forEach(doc => {
              if (doc.name.endsWith('/transactions/history')) return;
              const f = doc.fields || {};
              const docId = doc.name.split('/').pop();
              if (seenIds.has(docId)) return;
              seenIds.add(docId);

              const amount = Number(f.amount?.doubleValue ?? f.amount?.integerValue ?? f.amount?.stringValue ?? 0);
              const typeName = f.transactionType?.stringValue || f.operationType?.stringValue || f.type?.stringValue || 'عملية مستخدم';
              const rawDate = f.transactionDate?.timestampValue || f.createdAt?.timestampValue || f.preparationDate?.timestampValue || doc.createTime;
              const dateFormatted = rawDate ? new Date(rawDate).toLocaleString('ar-YE') : '';
              const prevBal = Number(f.previousBalance?.doubleValue ?? f.previousBalance?.integerValue ?? f.previousBalance?.stringValue ?? 0);
              const newBal = Number(f.newBalance?.doubleValue ?? f.newBalance?.integerValue ?? f.newBalance?.stringValue ?? 0);
              const receipt = f.transactionId?.stringValue || f.transid?.stringValue || f.operationId?.stringValue || f.receiptNumber?.stringValue || f.cardNumber?.stringValue || f.targetPhone?.stringValue || docId;
              const networkName = f.networkName?.stringValue || f.network?.stringValue || '';
              const destName = f.notes?.stringValue || networkName || f.className?.stringValue || f.targetPhone?.stringValue || typeName;

              const isDebit = (prevBal > newBal) || typeName.includes('سحب') || typeName.includes('سداد') || typeName.includes('تسديد') || typeName.includes('شراء') || typeName.includes('تحويل إلى') || (amount < 0);
              const isCredit = (newBal > prevBal) || typeName.includes('شحن') || typeName.includes('إيداع') || typeName.includes('تغذية');

              transactions.push({
                trxId: f.transactionId?.stringValue || f.transid?.stringValue || f.operationId?.stringValue || docId,
                id: docId,
                type: isDebit ? 'customer_withdraw' : (isCredit ? 'customer_deposit' : 'customer_operation'),
                typeName: typeName,
                date: dateFormatted,
                rawDate: rawDate,
                amount: Math.abs(amount),
                direction: isDebit ? 'debit' : 'credit',
                source: 'customer',
                sourceName: liveCustomer.name,
                customerId: uid,
                accountNumber: accNum || liveCustomer.accountNumber,
                destination: 'service',
                destinationName: destName,
                receiptNumber: receipt,
                cardNumber: f.cardNumber?.stringValue || '',
                network: networkName,
                category: f.category?.stringValue || f.itemType?.stringValue || '',
                targetPhone: f.targetPhone?.stringValue || f.recipientPhoneNumber?.stringValue || '',
                notes: f.notes?.stringValue || '',
                description: `${typeName} ${f.notes?.stringValue ? `(${f.notes.stringValue})` : ''} بمبلغ ${Math.abs(amount).toLocaleString()} ريال`,
                sourceBalanceBefore: prevBal,
                sourceBalanceAfter: newBal,
                status: f.status?.stringValue || 'completed'
              });
            });

            pageToken = txData.nextPageToken || '';
          } while (pageToken && pageCount < 5);
        } catch (e) {
          console.warn('Error fetching fallback transactions:', e);
        }
      }

      // 4. دمج العمليات المنفذة محلياً في لوحة التحكم للعميل (إن وجدت ولم تسجل بعد)
      const localTrx = (state.transactions || []).filter(
        t => String(t.customerId) === String(uid) || (accNum && String(t.accountNumber) === String(accNum))
      );
      localTrx.forEach(t => {
        const idToCheck = t.trxId || t.id;
        if (!seenIds.has(idToCheck) && !transactions.some(tx => tx.trxId === idToCheck || tx.id === idToCheck)) {
          seenIds.add(idToCheck);
          transactions.push(t);
        }
      });

      // ترتيب الحركات من الأحدث للأقدم
      transactions.sort((a, b) => new Date(b.rawDate || b.date || 0) - new Date(a.rawDate || a.date || 0));

      return {
        customer: liveCustomer,
        transactions: transactions
      };
    } catch (e) {
      console.error('Error fetching live customer transactions:', e);
      return { customer: null, transactions: [] };
    }
  }

  /**
   * جلب جميع عمليات المستخدمين الحقيقية عبر استعلام collectionGroup('transactions')
   */
  async fetchTransactions(customers = []) {
    try {
      const url = `${this.baseUrl}:runQuery?key=${this.apiKey}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'transactions', allDescendants: true }]
          }
        })
      });

      if (!response.ok) {
        throw new Error(`HTTP Error ${response.status}`);
      }

      const results = await response.json();
      const userMap = {};
      customers.forEach(c => {
        if (c.uid) userMap[c.uid] = c;
        if (c.id) userMap[c.id] = c;
        if (c.accountNumber) userMap[c.accountNumber] = c;
        if (c.phone) userMap[c.phone] = c;
      });

      const transactions = [];
      (results || []).forEach(item => {
        if (!item.document) return;
        const doc = item.document;
        const f = doc.fields || {};
        const docId = doc.name.split('/').pop();
        const parts = doc.name.split('/');
        const userIndex = parts.indexOf('users');
        const uid = f.userId?.stringValue || (userIndex !== -1 ? parts[userIndex + 1] : '');
        const accNum = f.accountNumber?.stringValue || f.clientNumber?.stringValue || '';
        const cust = userMap[uid] || userMap[accNum];

        const amount = Number(f.amount?.doubleValue ?? f.amount?.integerValue ?? f.amount?.stringValue ?? 0);
        const typeName = f.transactionType?.stringValue || f.operationType?.stringValue || f.type?.stringValue || 'عملية مستخدم';
        const rawDate = f.transactionDate?.timestampValue || f.createdAt?.timestampValue || f.preparationDate?.timestampValue || doc.createTime;
        const dateFormatted = rawDate ? new Date(rawDate).toLocaleString('ar-YE') : '';
        const prevBal = Number(f.previousBalance?.doubleValue ?? f.previousBalance?.integerValue ?? f.previousBalance?.stringValue ?? 0);
        const newBal = Number(f.newBalance?.doubleValue ?? f.newBalance?.integerValue ?? f.newBalance?.stringValue ?? 0);
        const receipt = f.transactionId?.stringValue || f.transid?.stringValue || f.operationId?.stringValue || f.receiptNumber?.stringValue || f.cardNumber?.stringValue || f.targetPhone?.stringValue || docId;

        // إذا كانت العملية تخص حساب مالك التطبيق أو تغذية الرصيد الخاص
        const isOwner = uid === this.ownerUid || f.transactionType?.stringValue === 'تغذية رصيد خاص' || (f.networkName?.stringValue && f.networkName.stringValue.includes('الرصيد الخاص'));
        if (isOwner) {
          const isDeposit = f.transactionType?.stringValue === 'تغذية رصيد خاص' || !f.transactionType?.stringValue?.includes('سحب');
          transactions.push({
            trxId: f.transactionId?.stringValue || f.transid?.stringValue || f.operationId?.stringValue || docId,
            id: docId,
            type: isDeposit ? 'owner_deposit' : 'owner_withdraw',
            typeName: f.transactionType?.stringValue || 'تغذية الرصيد الخاص',
            date: dateFormatted,
            rawDate: rawDate,
            amount: Math.abs(amount),
            direction: isDeposit ? 'credit' : 'debit',
            source: isDeposit ? 'owner_external' : 'owner_private',
            sourceName: isDeposit ? 'تمويل شخصي خارجي' : 'الرصيد الخاص بمالك النظام',
            destination: isDeposit ? 'owner_private' : 'owner_external',
            destinationName: isDeposit ? 'الرصيد الخاص بمالك النظام' : 'سحب من الرصيد الخاص',
            targetFund: 'private',
            executor: 'المدير العام',
            receiptNumber: receipt,
            notes: f.notes?.stringValue || '',
            description: f.notes?.stringValue || (isDeposit ? `تغذية الرصيد الخاص بمالك النظام بمبلغ ${Math.abs(amount).toLocaleString()} ريال` : `سحب من الرصيد الخاص بمبلغ ${Math.abs(amount).toLocaleString()} ريال`),
            sourceBalanceBefore: prevBal,
            sourceBalanceAfter: newBal,
            destBalanceBefore: prevBal,
            destBalanceAfter: newBal,
            status: f.status?.stringValue || 'completed'
          });
          return;
        }

        const isDebit = (prevBal > newBal) || typeName.includes('سحب') || typeName.includes('سداد') || typeName.includes('تسديد') || typeName.includes('شراء') || typeName.includes('تحويل إلى') || (amount < 0);
        const isCredit = (newBal > prevBal) || typeName.includes('شحن') || typeName.includes('إيداع') || typeName.includes('تغذية');

        if (cust) {
          cust.totalOperations = (cust.totalOperations || 0) + 1;
          cust.totalRecharge = (cust.totalRecharge || 0) + (isCredit ? Math.abs(amount) : 0);
          if (!cust.lastOperationAt || new Date(rawDate) > new Date(cust.lastOperationAt)) {
            cust.lastOperationAt = dateFormatted;
          }
        }

        const networkName = f.networkName?.stringValue || f.network?.stringValue || '';
        const destName = f.notes?.stringValue || networkName || f.className?.stringValue || f.targetPhone?.stringValue || typeName;

        transactions.push({
          trxId: f.transactionId?.stringValue || f.transid?.stringValue || f.operationId?.stringValue || docId,
          id: docId,
          type: isDebit ? 'customer_withdraw' : (isCredit ? 'customer_deposit' : 'customer_operation'),
          typeName: typeName,
          date: dateFormatted,
          rawDate: rawDate,
          amount: Math.abs(amount),
          direction: isDebit ? 'debit' : 'credit',
          source: 'customer',
          sourceName: cust ? `العميل: ${cust.name}` : `العميل: ${accNum || uid}`,
          customerId: uid,
          accountNumber: accNum,
          destination: 'service',
          destinationName: destName,
          executor: cust ? cust.name : 'المستخدم عبر التطبيق',
          receiptNumber: receipt,
          notes: f.notes?.stringValue || '',
          description: `${typeName} ${f.notes?.stringValue ? `(${f.notes.stringValue})` : ''} بمبلغ ${Math.abs(amount).toLocaleString()} ريال`,
          sourceBalanceBefore: prevBal,
          sourceBalanceAfter: newBal,
          status: f.status?.stringValue || 'completed'
        });
      });

      // ترتيب العمليات من الأحدث للأقدم
      transactions.sort((a, b) => new Date(b.rawDate || 0) - new Date(a.rawDate || 0));
      return transactions;
    } catch (e) {
      console.error('Error fetching user transactions from Firebase:', e);
      return [];
    }
  }

  /**
  /**
   * تحويل كائن البنك إلى صيغة فيربيس ريست API
   */
  _bankToFirestoreValue(b) {
    return {
      mapValue: {
        fields: {
          id: { stringValue: String(b.id || '') },
          bankName: { stringValue: String(b.bankName || '') },
          accountHolder: { stringValue: String(b.accountHolder || b.accountName || '') },
          accountNumber: { stringValue: String(b.accountNumber || '') },
          initialBalance: { doubleValue: Number(b.initialBalance) || 0 },
          balance: { doubleValue: Number(b.balance) || 0 },
          status: { stringValue: String(b.status || 'active') },
          icon: { stringValue: String(b.icon || 'building-columns') },
          createdAt: { stringValue: String(b.createdAt || new Date().toISOString()) }
        }
      }
    };
  }

  /**
   * تحويل صيغة فيربيس إلى كائن بنك جافاسكريبت
   */
  _firestoreValueToBank(item) {
    const f = item.mapValue?.fields || {};
    return {
      id: f.id?.stringValue || `bank-${Date.now().toString().slice(-4)}`,
      bankName: f.bankName?.stringValue || 'بنك',
      accountHolder: f.accountHolder?.stringValue || f.accountName?.stringValue || '',
      accountNumber: f.accountNumber?.stringValue || '',
      initialBalance: Number(f.initialBalance?.doubleValue ?? f.initialBalance?.integerValue ?? 0),
      balance: Number(f.balance?.doubleValue ?? f.balance?.integerValue ?? 0),
      status: f.status?.stringValue || 'active',
      icon: f.icon?.stringValue || 'building-columns',
      createdAt: f.createdAt?.stringValue || new Date().toISOString()
    };
  }

  /**
   * حفظ مصفوفة جميع البنوك في مستند موحد واحد banks/all_banks في فايربيس
   */
  async _saveAllBanksToFirestore(banks) {
    try {
      const url = `${this.baseUrl}/banks/all_banks?key=${this.apiKey}`;
      const payload = {
        fields: {
          banksList: {
            arrayValue: {
              values: banks.map(b => this._bankToFirestoreValue(b))
            }
          },
          updatedAt: { stringValue: new Date().toISOString() }
        }
      };

      const res = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        console.warn('Failed saving all_banks to Firebase:', res.status);
      }
    } catch (e) {
      console.warn('Error saving all_banks to Firebase:', e);
    }
  }

  /**
   * جلب بيانات الحسابات البنكية من المستند الموحد banks/all_banks في فايربيس
   */
  async fetchBankAccounts() {
    try {
      // 1. محاولة جلب المستند الموحد banks/all_banks
      const singleDocUrl = `${this.baseUrl}/banks/all_banks?key=${this.apiKey}`;
      const response = await fetch(singleDocUrl);
      if (response.ok) {
        const data = await response.json();
        const rawValues = data.fields?.banksList?.arrayValue?.values || [];
        if (rawValues.length > 0) {
          return rawValues.map(v => this._firestoreValueToBank(v));
        }
      }

      // 2. إذا لم يكن المستند الموحد موجوداً، نجلب الوثائق القديمة من كولكشن banks ونقوم بترحيلها لمستند واحد
      const legacyUrl = `${this.baseUrl}/banks?key=${this.apiKey}`;
      const legRes = await fetch(legacyUrl);
      if (legRes.ok) {
        const data = await legRes.json();
        const docs = (data.documents || []).filter(doc => !doc.name.endsWith('/all_banks'));
        if (docs.length > 0) {
          const legacyBanks = docs.map(doc => {
            const f = doc.fields || {};
            const id = doc.name.split('/').pop();
            const bankName = f.bankName?.stringValue || f.name?.stringValue || 'بنك';
            const accountNumber = f.accountNumber?.stringValue || '';
            const initialBalance = Number(f.initialBalance?.doubleValue ?? f.initialBalance?.integerValue ?? 0);
            const balance = Number(f.balance?.doubleValue ?? f.balance?.integerValue ?? initialBalance);
            const rawDate = f.createdAt?.stringValue || f.createdAt?.timestampValue || doc.createTime;
            const createdAt = rawDate ? new Date(rawDate).toISOString().split('T')[0] : '2026-01-01';

            return {
              id,
              bankName,
              accountNumber,
              initialBalance,
              balance,
              status: 'active',
              icon: 'building-columns',
              createdAt
            };
          });

          // حفظها وترحيلها في المستند الموحد فوراً
          await this._saveAllBanksToFirestore(legacyBanks);
          return legacyBanks;
        }
      }

      return [];
    } catch (e) {
      console.error('Error fetching bank accounts from Firebase:', e);
      return [];
    }
  }

  /**
   * إضافة حساب بنكي جديد وحفظه مع بقية البنوك داخل المستند الموحد banks/all_banks
   */
  async addBankAccount({ bankName, accountHolder = '', accountNumber = '', initialBalance = 0, executor = 'المدير العام' }) {
    initialBalance = Number(initialBalance) || 0;
    if (!bankName || !bankName.trim()) {
      throw new Error('يرجى إدخال اسم البنك أو المصرف.');
    }
    const cleanName = bankName.trim();
    const cleanHolder = (accountHolder || '').trim();
    const cleanAccount = (accountNumber || '').trim();

    // 1. جلب القائمة الحالية من المحرك أو الاسترجاع
    const currentBanks = this.engine.getState().accounts.bankAccounts || [];
    const bankId = `bank-${Date.now().toString().slice(-4)}`;

    const newBank = {
      id: bankId,
      bankName: cleanName,
      accountHolder: cleanHolder,
      accountName: cleanHolder,
      accountNumber: cleanAccount,
      initialBalance,
      balance: initialBalance,
      status: 'active',
      icon: 'building-columns',
      createdAt: new Date().toISOString()
    };

    // 2. تحديث المستند الموحد في فايربيس banks/all_banks (كافة البنوك في وثيقة واحدة)
    const updatedList = [...currentBanks, newBank];
    await this._saveAllBanksToFirestore(updatedList);

    // 3. قيد الحساب البنكي في المحرك المحاسبي المحلي
    return this.engine.addBankAccount({
      id: bankId,
      bankName: cleanName,
      accountHolder: cleanHolder,
      accountNumber: cleanAccount,
      initialBalance,
      executor
    });
  }

  /**
   * تحديث رصيد البنك في المستند الموحد في فايربيس
   */
  async updateBankBalance(bankId, newBalance) {
    if (!bankId) return;
    try {
      const currentBanks = this.engine.getState().accounts.bankAccounts || [];
      const updatedList = currentBanks.map(b => {
        if (b.id === bankId) {
          return { ...b, balance: Number(newBalance) || 0 };
        }
        return b;
      });
      await this._saveAllBanksToFirestore(updatedList);
    } catch (e) {
      console.warn('Error updating bank balance in Firebase all_banks:', e);
    }
  }

  /**
   * تعديل بيانات حساب بنكي وحفظها في مستند banks/all_banks
   */
  async updateBankAccount({ id, bankName, accountHolder, accountNumber }) {
    if (!id) throw new Error('معرف الحساب البنكي مفقود.');
    const state = this.engine.getState();
    const currentBanks = state.accounts.bankAccounts || [];
    const target = currentBanks.find(b => String(b.id) === String(id));
    if (!target) throw new Error('الحساب البنكي غير موجود.');

    if (bankName) target.bankName = bankName.trim();
    if (accountHolder !== undefined) {
      target.accountHolder = accountHolder.trim();
      target.accountName = accountHolder.trim();
    }
    if (accountNumber !== undefined) {
      target.accountNumber = accountNumber.trim();
    }

    await this._saveAllBanksToFirestore(currentBanks);
    if (typeof this.engine.updateBankAccount === 'function') {
      this.engine.updateBankAccount({ id, bankName, accountHolder, accountNumber });
    } else {
      this.engine.saveState(state);
    }
    return target;
  }

  /**
   * حذف حساب بنكي نهائياً من المستند الموحد في فايربيس والمحرك المحاسبي
   */
  async deleteBankAccount(bankId) {
    if (!bankId) throw new Error('معرف الحساب البنكي مفقود.');
    try {
      const currentBanks = this.engine.getState().accounts.bankAccounts || [];
      const updatedList = currentBanks.filter(b => b.id !== bankId);
      await this._saveAllBanksToFirestore(updatedList);
    } catch (e) {
      console.warn('Error deleting bank from Firebase all_banks:', e);
    }
    return this.engine.deleteBankAccount(bankId);
  }

  /**
   * جلب الإعلانات العامة لتطبيق العملاء من app_notifications/broadcast
   */
  async fetchBroadcastNotifications() {
    try {
      const url = `${this.baseUrl}/app_notifications/broadcast?key=${this.apiKey}`;
      const res = await fetch(url);
      if (!res.ok) return { current: null, announcements: [] };
      const data = await res.json();
      const f = data.fields || {};
      
      const current = {
        id: f.id?.stringValue || '',
        title: f.title?.stringValue || '',
        body: f.body?.stringValue || '',
        type: f.type?.stringValue || 'general',
        sender: f.sender?.stringValue || 'إدارة القحوم',
        updatedAt: f.updatedAt?.timestampValue || f.updatedAt?.stringValue || f.createdAt?.timestampValue || ''
      };

      const rawValues = f.announcements?.arrayValue?.values || [];
      const announcements = rawValues.map(v => {
        const item = v.mapValue?.fields || {};
        return {
          id: item.id?.stringValue || '',
          title: item.title?.stringValue || '',
          body: item.body?.stringValue || '',
          date: item.date?.stringValue || '',
          type: item.type?.stringValue || 'general',
          sender: item.sender?.stringValue || 'إدارة القحوم',
          createdAt: item.createdAt?.stringValue || ''
        };
      });

      if (announcements.length === 0 && current.title) {
        announcements.push({
          id: current.id || 'ann_latest',
          title: current.title,
          body: current.body,
          date: current.updatedAt ? new Date(current.updatedAt).toLocaleString('ar-YE') : 'مؤخراً',
          type: current.type,
          sender: current.sender,
          createdAt: current.updatedAt
        });
      }

      return { current, announcements };
    } catch (e) {
      console.warn('Error fetching broadcast notifications:', e);
      return { current: null, announcements: [] };
    }
  }

  // ==========================================
  // إعدادات ومفاتيح إرسال الإشعارات السحابية الرسمية FCM V1
  // ==========================================
  _fcmV1Config = {
    projectId: 'al-qahoum',
    clientEmail: 'firebase-adminsdk-fbsvc@al-qahoum.iam.gserviceaccount.com',
    privateKey: `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQDJKHCp23QDNxgJ
yY47GZQK4ypcyZQ0HFk05FwvqSxbU3oS+ozsNLjsGKMOjeAEKA4cgjtGCg0IJTjC
MflDck4QkyfT0N6X0A+PLKarFUQqJ4cy0+csVQ9bNNvESvufikgcmP64JSzsnx6Z
KE/aH4+TjlL0t0r8urLlN0usrM7GzjpuuMAYFXVuLTDptCW9iAXwuzamb+mIqnER
enizLYQZPvid3oFtUDNPUJUyjLCvmb3d38gaemkxhsEWQ0HeT8D+3p96NJv5/nt1
DWUmXxwL5lIN44f+m7wIzz8t0Uw6syXvSRGfzNymz+e3+PrWPoEAjhfLz2U43VO6
wTKP23vfAgMBAAECggEAL5AoU4FYRQpZ3LaTstWxc4GTGq1vJYMudJsqUPqnSlDK
pIIpoBA3SVvp8h8JwPHXpFYGveDShAKJESHP1mrImpKw8ByLBUpk422jWwCERZNj
HFmOZ6UVJHOzIw63wFlqA5kJYXEo1iopif1GJEUiJbmZU9OjH27lrd0NP578pXTi
QYH8mOhgLcr4+TNXlWmOlbbN52sjwFJrJ8xrlYtMm2iXd/p/wBkTdvqhgvYEqgF4
2aCqbVSi4lOf7iFHF7i0ykou5l07un6MYMMg1ceoxofYonC2pOk0n+r6J93a8FW3
mcbwCBhHCf/x7dUm++gfN8Nj8Pzo0yhMO+IS+kY3wQKBgQDyLJQgzvsFCMOWwZZ7
ESCVrcr6pAxyfOCim3QTyBhmTkda2nuBcR6uQedvCRtMX2rylruD5w1oatN5w6tt
bYAaYD9uF1DWapzADhOTYACR5fucB3oCOEBUh5dLq4njZMW7Kz0JTg0jCN0UrBGj
xgjLvF1pmXz0XE7pE+TFap6RbQKBgQDUpGb/2VfggDCHMD0byuo2yFWLNFQ2wfB5
DAmCn18Xmj7N/kyJZFMHwsUgYvERUHpYHNMNHzhmB7/L/EVGFZ80YZRV/Ib1aFsk
e7vO/AT090DDVfO/ThdQnznmPuAkzTGdQq71s0e8OP4gImL3GGsuueeIdS66FC2u
6Twhm8S++wKBgBVsyDYW2bJaUiN2QP/mRgG3/GssNEW0spLwOda+Lxpt9nYdOiv7
fAFipzz1i0q4blfD6hcDS/Ze7RKqsvHdbCXpOfNdcLNnfzKmjCjPp31A4X+uUab8
nwRbcpEpPeu2MKAcdSvrkdH1qMl5Z54bmQ+dPI5pG9rqh7irH+QvSJQJAoGBAM7p
hpwwxjTbJ910UBIqOgvClpLVAZki0DdJQjvLjoFuAuz5JUqPx8eGe8DO5hpeAB6b
NbbQCVYm9jesq0/OHFOhG/Erv7sup3lxuUdorf4cVfV9PqiJeWBm/7UOu5az4DJR
P+QvZn89yfJE453jMfCOz0BWHnjMx8Mqiut9Ik5fAoGBANWNqCXAob1pUnh9jc7K
BoJ1d/5pHw0G3FHpz05AyphQy8gn1Kt+hsVXIxsV0r88amKHtvIJ0klaU7tZnRqp
KiL8mOmR2G1vOFdwUi+uyTsHgvVMCcAJ3+vZJyo0mhl4xIfhgVR0BKLEG7iVoq4Y
3+Igewc3NgGCdTuVeCmhDhsO
-----END PRIVATE KEY-----`
  };
  _cachedFcmAccessToken = null;
  _cachedFcmTokenExpiry = 0;

  /**
   * توليد توكن الوصول الآمن Google OAuth2 لسيرفرات FCM V1
   * يستخدم jsrsasign أو Web Crypto بحسب البيئة المتوفرة لضمان العمل في file:/// وسيرفرات الويب
   */
  async getFcmV1AccessToken() {
    const now = Math.floor(Date.now() / 1000);
    if (this._cachedFcmAccessToken && now < (this._cachedFcmTokenExpiry - 300)) {
      return this._cachedFcmAccessToken;
    }

    const cfg = this._fcmV1Config;
    const header = { alg: 'RS256', typ: 'JWT' };
    const claim = {
      iss: cfg.clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now
    };

    let jwt = '';
    // 1. استخدام مكتبة jsrsasign إذا كانت متوفرة (تعمل في كل البيئات بما فيها file:///)
    if (typeof window !== 'undefined' && window.KJUR && window.KJUR.jws && window.KJUR.jws.JWS) {
      jwt = window.KJUR.jws.JWS.sign('RS256', JSON.stringify(header), JSON.stringify(claim), cfg.privateKey);
    } else if (typeof window !== 'undefined' && window.crypto && window.crypto.subtle) {
      // 2. استخدام Web Crypto API كبديل في المتصفح الآمن
      const pem = cfg.privateKey;
      const pemHeader = '-----BEGIN PRIVATE KEY-----';
      const pemFooter = '-----END PRIVATE KEY-----';
      const pemContents = pem.substring(pem.indexOf(pemHeader) + pemHeader.length, pem.lastIndexOf(pemFooter)).replace(/\s+/g, '');
      const binaryDer = Uint8Array.from(atob(pemContents), c => c.charCodeAt(0));

      const cryptoKey = await window.crypto.subtle.importKey(
        'pkcs8',
        binaryDer.buffer,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['sign']
      );

      const b64Url = (obj) => {
        const str = typeof obj === 'string' ? obj : JSON.stringify(obj);
        return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      };

      const encHeader = b64Url(header);
      const encClaim = b64Url(claim);
      const dataToSign = new TextEncoder().encode(`${encHeader}.${encClaim}`);

      const signature = await window.crypto.subtle.sign('RSASSA-PKCS1-v1_5', cryptoKey, dataToSign);
      const encSig = btoa(String.fromCharCode(...new Uint8Array(signature))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      jwt = `${encHeader}.${encClaim}.${encSig}`;
    } else {
      throw new Error('لم يتم العثور على محرك تشفير JWT. يرجى التأكد من تحميل jsrsasign.min.js.');
    }

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}`
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`فشل الحصول على تصريح جوجل السحابي (${res.status}): ${errText}`);
    }

    const json = await res.json();
    this._cachedFcmAccessToken = json.access_token;
    this._cachedFcmTokenExpiry = now + (json.expires_in || 3600);
    return this._cachedFcmAccessToken;
  }

  /**
   * إرسال إشعار سحابي رسمي FCM V1 يوقظ الهاتف حتى لو كان التطبيق مغلقاً تماماً
   */
  async sendFcmV1PushNotification({ title, body, type = 'general' }) {
    try {
      const token = await this.getFcmV1AccessToken();
      const sendUrl = `https://fcm.googleapis.com/v1/projects/${this._fcmV1Config.projectId}/messages:send`;

      const createMsgPayload = (target) => ({
        message: {
          ...target,
          notification: {
            title: title.trim(),
            body: body.trim()
          },
          android: {
            priority: 'HIGH',
            collapse_key: 'alqahoum_broadcast',
            notification: {
              channel_id: 'alqahoum_notifications_channel',
              tag: 'alqahoum_broadcast',
              icon: 'ic_notification',
              sound: 'default',
              notification_priority: 'PRIORITY_MAX',
              default_sound: true,
              default_vibrate_timings: true,
              visibility: 'PUBLIC',
              click_action: 'FLUTTER_NOTIFICATION_CLICK'
            }
          },
          data: {
            title: title.trim(),
            body: body.trim(),
            type: type || 'general',
            click_action: 'FLUTTER_NOTIFICATION_CLICK'
          }
        }
      });

      // إرسال رسالة واحدة موحدة للموضوع العام لجميع الأجهزة مع منع التكرار
      const res = await fetch(sendUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(createMsgPayload({ topic: 'all_users' }))
      });

      if (!res.ok) {
        const errText = await res.text();
        console.warn('FCM Topic dispatch warning:', res.status, errText);
      } else {
        const resData = await res.json();
        console.log('FCM single broadcast dispatched OK:', resData.name);
      }
    } catch (e) {
      console.warn('FCM V1 push dispatch error:', e);
      throw e;
    }
  }

  /**
   * إرسال إشعار عام لجميع مستخدمي التطبيق وحفظه في app_notifications/broadcast
   */
  async sendBroadcastNotification({ title, body, type = 'general' }) {
    const cleanTitle = (title || '').trim();
    const cleanBody = (body || '').trim();
    if (!cleanTitle || !cleanBody) {
      throw new Error('يرجى كتابة عنوان الإشعار ونص الرسالة.');
    }

    // 1. إرسال إشعار سحابي حقيقي V1 لسيرفرات جوجل لإيقاظ الهواتف المغلقة فوراً
    await this.sendFcmV1PushNotification({ title: cleanTitle, body: cleanBody, type });

    const { announcements } = await this.fetchBroadcastNotifications();
    const notifId = `ann_${Date.now()}`;
    const nowIso = new Date().toISOString();
    const dateFormatted = new Date().toLocaleString('ar-YE', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    const newAnnouncement = {
      id: notifId,
      title: cleanTitle,
      body: cleanBody,
      date: dateFormatted,
      type: type || 'general',
      sender: 'إدارة القحوم',
      createdAt: nowIso
    };

    const updatedAnnouncements = [newAnnouncement, ...announcements.filter(a => a.id !== notifId)].slice(0, 40);

    const payload = {
      fields: {
        id: { stringValue: notifId },
        title: { stringValue: cleanTitle },
        body: { stringValue: cleanBody },
        sender: { stringValue: 'إدارة القحوم' },
        type: { stringValue: type || 'general' },
        updatedAt: { timestampValue: nowIso },
        createdAt: { timestampValue: nowIso },
        announcements: {
          arrayValue: {
            values: updatedAnnouncements.map(a => ({
              mapValue: {
                fields: {
                  id: { stringValue: String(a.id || '') },
                  title: { stringValue: String(a.title || '') },
                  body: { stringValue: String(a.body || '') },
                  date: { stringValue: String(a.date || '') },
                  type: { stringValue: String(a.type || 'general') },
                  sender: { stringValue: String(a.sender || 'إدارة القحوم') },
                  createdAt: { stringValue: String(a.createdAt || nowIso) }
                }
              }
            }))
          }
        }
      }
    };

    const url = `${this.baseUrl}/app_notifications/broadcast?key=${this.apiKey}`;
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`فشل إرسال الإشعار لفايربيس (كود ${res.status}): ${errText}`);
    }

    return newAnnouncement;
  }

  /**
   * حذف إشعار عام من السجل في فايربيس
   */
  async deleteBroadcastNotification(notificationId) {
    if (!notificationId) return;
    const { announcements } = await this.fetchBroadcastNotifications();
    const updated = announcements.filter(a => a.id !== notificationId);
    const latest = updated[0] || null;

    const nowIso = new Date().toISOString();
    const payload = {
      fields: {
        id: { stringValue: latest ? latest.id : '' },
        title: { stringValue: latest ? latest.title : '' },
        body: { stringValue: latest ? latest.body : '' },
        sender: { stringValue: latest ? latest.sender : 'إدارة القحوم' },
        type: { stringValue: latest ? latest.type : 'general' },
        updatedAt: { timestampValue: nowIso },
        announcements: {
          arrayValue: {
            values: updated.map(a => ({
              mapValue: {
                fields: {
                  id: { stringValue: String(a.id || '') },
                  title: { stringValue: String(a.title || '') },
                  body: { stringValue: String(a.body || '') },
                  date: { stringValue: String(a.date || '') },
                  type: { stringValue: String(a.type || 'general') },
                  sender: { stringValue: String(a.sender || 'إدارة القحوم') },
                  createdAt: { stringValue: String(a.createdAt || nowIso) }
                }
              }
            }))
          }
        }
      }
    };

    const url = `${this.baseUrl}/app_notifications/broadcast?key=${this.apiKey}`;
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      throw new Error(`فشل تحديث الإشعارات في فايربيس: ${res.status}`);
    }
  }

  /**
   * حذف جميع الإشعارات العامة وتفريغ شاشة إعلانات التطبيق بالكامل
   */
  async clearAllBroadcastNotifications() {
    const nowIso = new Date().toISOString();
    const payload = {
      fields: {
        id: { stringValue: '' },
        title: { stringValue: '' },
        body: { stringValue: '' },
        sender: { stringValue: 'إدارة القحوم' },
        type: { stringValue: 'general' },
        updatedAt: { timestampValue: nowIso },
        announcements: {
          arrayValue: {
            values: []
          }
        }
      }
    };

    const url = `${this.baseUrl}/app_notifications/broadcast?key=${this.apiKey}`;
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      throw new Error(`فشل تفريغ الإشعارات من فايربيس: ${res.status}`);
    }
  }

  /**
   * المزامنة الشاملة لبيانات العملاء والبنوك (العمليات تُجلب حية ومباشرة لكل عميل دون كاش)
   */
  async syncAll() {
    const customers = await this.fetchCustomers();
    const banks = await this.fetchBankAccounts();
    const userTransactions = await this.fetchTransactions(customers);

    const state = this.engine.getState();
    if (customers.length > 0) {
      state.customers = customers;
    }

    // الاحتفاظ بالعمليات الداخلية وحركات الرصيد الخاص ودمجها مع حركات المستخدمين
    const existingTransactions = state.transactions || [];
    const internalSystemTrx = existingTransactions.filter(
      t => t.source === 'owner_private' || t.destination === 'owner_private' || t.targetFund === 'private' || t.type === 'owner_deposit' || t.type === 'owner_withdraw' || t.type === 'bank_operation' || t.type === 'bank_deposit' || t.type === 'bank_withdraw' || t.type === 'settlement' || t.type === 'debt_created' || t.type === 'debt_repaid'
    );
    state.transactions = [...userTransactions, ...internalSystemTrx];

    // مزامنة الحسابات البنكية من قاعدة البيانات
    state.accounts.bankAccounts = banks;

    this.engine.saveState(state);
    return {
      success: true,
      customersCount: customers.length,
      transactionsCount: userTransactions.length,
      banksCount: banks.length,
      totalCustomerBalance: customers.reduce((sum, c) => sum + (Number(c.balance) || 0), 0)
    };
  }

  /**
   * تغذية الرصيد الخاص بمالك التطبيق (771042329) وتحديث حسابه مباشرة في فايربيس
   */
  async depositOwnerPrivateBalance({ amount, source = 'external', bankId = null, receiptNumber = '', notes = '', executor = 'المدير العام' }) {
    const numAmount = Number(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      throw new Error('يرجى إدخال مبلغ تغذية صالح وأكبر من صفر.');
    }

    const state = this.engine.getState();
    const currentBalance = Number(state.accounts.ownerPrivateBalance) || 0;
    const newBalance = currentBalance + numAmount;
    const ownerUid = this.ownerUid || state.accounts?.ownerUid || 'M0ft83L9UoOQROAMmAKQZ1Vofc43';

    // 1. تحديث رصيد حساب المالك في فايربيس
    const patchUrl = `${this.baseUrl}/users/${ownerUid}?updateMask.fieldPaths=balance&key=${this.apiKey}`;
    const patchRes = await fetch(patchUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          balance: { doubleValue: newBalance }
        }
      })
    });

    if (!patchRes.ok) {
      const errText = await patchRes.text();
      console.error('Failed to update owner balance in Firebase:', errText);
      throw new Error(`تعذر تحديث رصيد المالك في فايربيس: HTTP ${patchRes.status}`);
    }

    const trxId = this.engine.generateTrxId();

    // 2. تسجيل قيد العملية في كولكشن transactions الفرعي للمالك في فايربيس وتحديث مستند history الموحد
    const txUrl = `${this.baseUrl}/users/${ownerUid}/transactions?key=${this.apiKey}`;
    await fetch(txUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          transactionId: { stringValue: trxId },
          amount: { doubleValue: numAmount },
          transactionType: { stringValue: 'تغذية رصيد خاص' },
          networkName: { stringValue: 'الرصيد الخاص - إدارة التطبيق' },
          receiptNumber: { stringValue: receiptNumber || trxId },
          notes: { stringValue: notes || 'تغذية الرصيد الخاص بمالك النظام' },
          previousBalance: { doubleValue: currentBalance },
          newBalance: { doubleValue: newBalance },
          status: { stringValue: 'completed' },
          transactionDate: { timestampValue: new Date().toISOString() }
        }
      })
    }).catch(e => console.warn('Could not record owner tx in firestore:', e));

    this.appendTransactionToHistory(ownerUid, {
      transactionId: trxId,
      id: trxId,
      transactionType: 'تغذية رصيد خاص',
      operationType: 'تغذية رصيد خاص',
      network: 'الرصيد الخاص',
      category: 'تمويل',
      cardNumber: '',
      targetPhone: '771042329',
      amount: numAmount,
      previousBalance: currentBalance,
      newBalance: newBalance,
      status: 'completed',
      date: new Date().toISOString(),
      notes: notes || 'تغذية الرصيد الخاص بمالك النظام',
      receiptNumber: receiptNumber || trxId
    }).catch(e => console.warn('Could not append owner tx to history:', e));

    // 3. قيد العملية في المحرك المحاسبي المزدوج
    const accRes = this.engine.depositToOwnerPrivateBalance({
      amount: numAmount,
      source,
      bankId,
      receiptNumber: receiptNumber || trxId,
      notes: notes || 'تغذية الرصيد الخاص بمالك التطبيق (771042329)',
      executor
    });

    // 4. إذا كان المصدر بنك، نحدث رصيد البنك في فايربيس
    if (source === 'bank' && bankId) {
      const updatedState = this.engine.getState();
      const updatedBank = (updatedState.accounts.bankAccounts || []).find(b => b.id === bankId);
      if (updatedBank) {
        this.updateBankBalance(bankId, updatedBank.balance);
      }
    }

    return {
      success: true,
      trxId: accRes.trxId || trxId,
      newBalance,
      ownerUid
    };
  }

  /**
   * شحن رصيد عميل وتحديثه مباشرة في قاعدة بيانات فايربيس
   */
  async depositCustomerBalance({ customerId, amount, notes = '', paymentMethod = 'cash', bankId = null, receiptNumber = '', executor = 'المدير العام' }) {
    const numAmount = Number(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      throw new Error('يرجى إدخال مبلغ شحن صالح وأكبر من صفر.');
    }

    const state = this.engine.getState();
    const customer = (state.customers || []).find(c => String(c.id) === String(customerId) || String(c.uid) === String(customerId));
    if (!customer) {
      throw new Error('العميل غير موجود في النظام.');
    }

    if (customer.phone === '771042329' || customer.accountNumber === '771042329') {
      throw new Error('هذا الحساب خاص بمالك التطبيق (الرصيد الخاص) وهو معتزل عن حسابات العملاء.');
    }

    const currentBalance = Number(customer.balance) || 0;
    const newBalance = currentBalance + numAmount;
    const uid = customer.uid || customer.id || customerId;
    const patchUrl = `${this.baseUrl}/users/${uid}?updateMask.fieldPaths=balance&key=${this.apiKey}`;

    // 1. تحديث الرصيد مباشرة في فايربيس
    const patchRes = await fetch(patchUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          balance: { doubleValue: newBalance }
        }
      })
    });

    if (!patchRes.ok) {
      const errData = await patchRes.json().catch(() => ({}));
      throw new Error(errData.error?.message || `فشل تحديث الرصيد في فايربيس (${patchRes.status})`);
    }

    // 2. تسجيل العملية في فرع حركات العميل في فايربيس وتحديث المستند الموحد history
    const trxId = `DEP-${Date.now()}`;
    const txUrl = `${this.baseUrl}/users/${uid}/transactions?key=${this.apiKey}`;
    await fetch(txUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          userId: { stringValue: uid },
          transactionId: { stringValue: trxId },
          accountNumber: { stringValue: customer.accountNumber || '' },
          clientNumber: { stringValue: customer.accountNumber || '' },
          amount: { doubleValue: numAmount },
          transactionType: { stringValue: 'تغذية رصيد (شحن)' },
          notes: { stringValue: notes || 'شحن رصيد العميل عبر لوحة التحكم' },
          previousBalance: { doubleValue: currentBalance },
          newBalance: { doubleValue: newBalance },
          status: { stringValue: 'completed' },
          transactionDate: { timestampValue: new Date().toISOString() }
        }
      })
    }).catch(e => console.warn('Could not record tx in firestore:', e));

    this.appendTransactionToHistory(uid, {
      transactionId: trxId,
      id: trxId,
      transactionType: 'تغذية رصيد (شحن)',
      operationType: 'شحن رصيد عميل',
      network: paymentMethod === 'bank' ? 'بنكي' : 'كاش',
      category: 'شحن',
      cardNumber: '',
      targetPhone: customer.phone || '',
      amount: numAmount,
      previousBalance: currentBalance,
      newBalance: newBalance,
      status: 'completed',
      date: new Date().toISOString(),
      notes: notes || 'شحن رصيد العميل عبر لوحة التحكم',
      receiptNumber: receiptNumber || trxId,
      accountNumber: customer.accountNumber || '',
      clientNumber: customer.accountNumber || ''
    }).catch(e => console.warn('Could not append to history:', e));

    // 3. تحديث حالة المحرك المحاسبي المحلي
    customer.balance = newBalance;
    customer.totalDeposits = (Number(customer.totalDeposits) || 0) + numAmount;
    customer.totalOperations = (customer.totalOperations || 0) + 1;
    customer.lastOperationAt = new Date().toLocaleString('ar-YE');

    let sourceName = 'الكاش';
    if (paymentMethod === 'cash') {
      state.accounts.cashBalance = (Number(state.accounts.cashBalance) || 0) + numAmount;
    } else if (paymentMethod === 'bank' && bankId) {
      const bank = (state.accounts.bankAccounts || []).find(b => b.id === bankId);
      if (bank) {
        bank.balance = (Number(bank.balance) || 0) + numAmount;
        sourceName = bank.bankName;
        this.updateBankBalance(bank.id, bank.balance);
      }
    }

    const newTrx = {
      trxId: trxId,
      id: trxId,
      type: 'customer_deposit',
      typeName: 'شحن رصيد عميل',
      date: new Date().toLocaleString('ar-YE'),
      rawDate: new Date().toISOString(),
      amount: numAmount,
      source: paymentMethod === 'cash' ? 'cash' : 'bank',
      sourceName: sourceName,
      customerId: uid,
      accountNumber: customer.accountNumber,
      destination: 'customer',
      destinationName: `العميل: ${customer.name}`,
      executor: executor,
      receiptNumber: receiptNumber || trxId,
      notes: notes || 'شحن رصيد',
      description: `شحن رصيد العميل ${customer.name} بمبلغ ${numAmount.toLocaleString()} ريال عبر ${sourceName}`,
      destBalanceBefore: currentBalance,
      destBalanceAfter: newBalance,
      status: 'completed'
    };

    state.transactions = [newTrx, ...(state.transactions || [])];
    this.engine.saveState(state);

    return {
      success: true,
      newBalance,
      previousBalance: currentBalance,
      amount: numAmount,
      trxId
    };
  }

  /**
   * سحب من رصيد عميل وتحديثه مباشرة في قاعدة بيانات فايربيس
   */
  async withdrawCustomerBalance({ customerId, amount, reason, destination = 'cash', bankId = null, executor = 'المدير العام' }) {
    const numAmount = Number(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      throw new Error('يرجى إدخال مبلغ سحب صالح وأكبر من صفر.');
    }

    const state = this.engine.getState();
    const customer = (state.customers || []).find(c => String(c.id) === String(customerId) || String(c.uid) === String(customerId));
    if (!customer) {
      throw new Error('العميل غير موجود في النظام.');
    }

    if (customer.phone === '771042329' || customer.accountNumber === '771042329') {
      throw new Error('هذا الحساب خاص بمالك التطبيق (الرصيد الخاص) وهو معتزل عن حسابات العملاء.');
    }

    const currentBalance = Number(customer.balance) || 0;
    if (currentBalance < numAmount) {
      throw new Error(`رصيد العميل الحالي (${currentBalance.toLocaleString()} ريال) لا يكفي لسحب مبلغ (${numAmount.toLocaleString()} ريال).`);
    }

    const newBalance = currentBalance - numAmount;
    const uid = customer.uid || customer.id || customerId;
    const patchUrl = `${this.baseUrl}/users/${uid}?updateMask.fieldPaths=balance&key=${this.apiKey}`;

    // 1. تحديث الرصيد مباشرة في فايربيس
    const patchRes = await fetch(patchUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          balance: { doubleValue: newBalance }
        }
      })
    });

    if (!patchRes.ok) {
      const errData = await patchRes.json().catch(() => ({}));
      throw new Error(errData.error?.message || `فشل تحديث الرصيد في فايربيس (${patchRes.status})`);
    }

    // 2. تسجيل العملية في فرع حركات العميل في فايربيس وتحديث المستند الموحد history
    const trxId = `WTH-${Date.now()}`;
    const txUrl = `${this.baseUrl}/users/${uid}/transactions?key=${this.apiKey}`;
    await fetch(txUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          userId: { stringValue: uid },
          transactionId: { stringValue: trxId },
          accountNumber: { stringValue: customer.accountNumber || '' },
          clientNumber: { stringValue: customer.accountNumber || '' },
          amount: { doubleValue: numAmount },
          transactionType: { stringValue: 'سحب رصيد إداري' },
          notes: { stringValue: reason || 'سحب من رصيد العميل عبر لوحة التحكم' },
          previousBalance: { doubleValue: currentBalance },
          newBalance: { doubleValue: newBalance },
          status: { stringValue: 'completed' },
          transactionDate: { timestampValue: new Date().toISOString() }
        }
      })
    }).catch(e => console.warn('Could not record tx in firestore:', e));

    this.appendTransactionToHistory(uid, {
      transactionId: trxId,
      id: trxId,
      transactionType: 'سحب رصيد إداري',
      operationType: 'سحب من رصيد عميل',
      network: destination === 'bank' ? 'بنكي' : 'كاش',
      category: 'سحب',
      cardNumber: '',
      targetPhone: customer.phone || '',
      amount: numAmount,
      previousBalance: currentBalance,
      newBalance: newBalance,
      status: 'completed',
      date: new Date().toISOString(),
      notes: reason || 'سحب من رصيد العميل عبر لوحة التحكم',
      receiptNumber: trxId,
      accountNumber: customer.accountNumber || '',
      clientNumber: customer.accountNumber || ''
    }).catch(e => console.warn('Could not append to history:', e));

    // 3. تحديث حالة المحرك المحاسبي المحلي
    customer.balance = newBalance;
    customer.totalOperations = (customer.totalOperations || 0) + 1;
    customer.lastOperationAt = new Date().toLocaleString('ar-YE');

    // زيادة السيولة النقدية أو البنكية بناءً على وجهة السحب
    let destName = 'الكاش';
    if (destination === 'cash') {
      state.accounts.cashBalance = (Number(state.accounts.cashBalance) || 0) + numAmount;
    } else if (destination === 'bank' && bankId) {
      const bank = (state.accounts.bankAccounts || []).find(b => b.id === bankId);
      if (bank) {
        bank.balance = (Number(bank.balance) || 0) + numAmount;
        destName = bank.bankName;
        this.updateBankBalance(bank.id, bank.balance);
      }
    } else {
      destName = 'تسليم نقدي للعميل';
    }

    // تسجيل في دفتر العمليات العام
    const newTrx = {
      trxId: trxId,
      id: trxId,
      type: 'customer_withdraw',
      typeName: 'سحب من رصيد عميل',
      date: new Date().toLocaleString('ar-YE'),
      rawDate: new Date().toISOString(),
      amount: numAmount,
      source: 'customer',
      sourceName: `العميل: ${customer.name}`,
      customerId: uid,
      accountNumber: customer.accountNumber,
      destination: destination,
      destinationName: destName,
      executor: executor,
      receiptNumber: trxId,
      notes: reason || 'سحب إداري',
      description: `سحب مبلغ ${numAmount.toLocaleString()} ريال من رصيد العميل ${customer.name} وإيداعه في ${destName}`,
      sourceBalanceBefore: currentBalance,
      sourceBalanceAfter: newBalance,
      status: 'completed'
    };

    state.transactions = [newTrx, ...(state.transactions || [])];
    this.engine.saveState(state);

    return {
      success: true,
      newBalance,
      previousBalance: currentBalance,
      amount: numAmount,
      trxId
    };
  }

  /**
   * حذف عميل بالكامل مع كافة عملياته مباشرة من فايربيس
   */
  async deleteCustomerCompletely(customerId) {
    const state = this.engine.getState();
    const customer = (state.customers || []).find(c => String(c.id) === String(customerId) || String(c.uid) === String(customerId));
    if (!customer) {
      throw new Error('العميل غير موجود.');
    }

    if (customer.phone === '771042329' || customer.accountNumber === '771042329') {
      throw new Error('هذا الحساب خاص بمالك التطبيق (الرصيد الخاص) ولا يمكن سحبه كعميل.');
    }

    const uid = customer.uid || customer.id || customerId;

    // 1. جلب وحذف جميع وثائق العمليات الخاصة به من فايربيس (users/{uid}/transactions)
    try {
      const txUrl = `${this.baseUrl}/users/${uid}/transactions?pageSize=300&key=${this.apiKey}`;
      const txRes = await fetch(txUrl).then(r => r.json()).catch(() => null);
      if (txRes && txRes.documents && txRes.documents.length > 0) {
        for (const doc of txRes.documents) {
          const docUrl = `https://firestore.googleapis.com/v1/${doc.name}?key=${this.apiKey}`;
          await fetch(docUrl, { method: 'DELETE' }).catch(e => console.warn('Err deleting tx:', e));
        }
      }
    } catch (e) {
      console.warn('Error deleting user sub-transactions:', e);
    }

    // 2. حذف وثيقة العميل نفسها من كولكشن users في فايربيس
    const userUrl = `${this.baseUrl}/users/${uid}?key=${this.apiKey}`;
    const delRes = await fetch(userUrl, { method: 'DELETE' });
    if (!delRes.ok && delRes.status !== 404) {
      const errData = await delRes.json().catch(() => ({}));
      throw new Error(errData.error?.message || `فشل حذف العميل من فايربيس (${delRes.status})`);
    }

    // 3. حذف العميل والعمليات والديون من الذاكرة المحلية
    state.customers = (state.customers || []).filter(c => String(c.id) !== String(customerId) && String(c.uid) !== String(uid) && String(c.id) !== String(uid));
    state.transactions = (state.transactions || []).filter(t => 
      String(t.customerId) !== String(uid) && 
      String(t.customerId) !== String(customerId) && 
      (!customer.accountNumber || String(t.accountNumber) !== String(customer.accountNumber))
    );
    if (state.debts) {
      state.debts = state.debts.filter(d => String(d.customerId) !== String(uid) && String(d.customerId) !== String(customerId));
    }

    // تسجيل حركة تدقيق أمني
    this.engine.logAudit(state, {
      user: 'المدير العام',
      action: 'customer_deleted',
      actionTitle: `حذف العميل ${customer.name} وعملياته نهائياً`,
      details: `تم حذف حساب العميل ${customer.name} (رقم ${customer.accountNumber}) وكافة عملياته نهائياً من قاعدة بيانات فايربيس.`
    });

    this.engine.saveState(state);

    return {
      success: true,
      deletedCustomer: customer.name
    };
  }
}

// تصدير الكائن عالمياً
window.firebaseService = new FirebaseService(window.accountingEngine);
