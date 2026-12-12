import {
  initializeTestEnvironment,
  RulesTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, deleteDoc, serverTimestamp, Timestamp } from 'firebase/firestore';
import fs from 'fs';

let testEnv: RulesTestEnvironment;

describe('Firestore Security Rules', () => {
  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'rules-test-project',
      firestore: {
        rules: fs.readFileSync('firestore.rules', 'utf8'),
        host: '127.0.0.1',
        port: 8080,
      },
    });
  });

  after(async () => {
    await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  it('Payload 1: Deny role change to admin for non-admin user', async () => {
    const userId = 'user1';
    const context = testEnv.authenticatedContext(userId, { email: 'user@test.com', email_verified: true });
    const userDoc = doc(context.firestore(), 'users', userId);
    
    // Initial setup with admin
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', userId), {
        uid: userId,
        email: 'user@test.com',
        role: 'user',
        displayName: 'Old Name'
      });
    });

    await assertFails(updateDoc(userDoc, { role: 'admin' }));
  });

  it('Part 2 Test: Deny level change or levelExpiresAt change for non-admin user', async () => {
    const userId = 'user1';
    const context = testEnv.authenticatedContext(userId, { email: 'user@test.com', email_verified: true });
    const userDoc = doc(context.firestore(), 'users', userId);

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', userId), {
        uid: userId,
        email: 'user@test.com',
        role: 'user',
        level: 1
      });
    });

    await assertFails(updateDoc(userDoc, { level: 3 }));
    await assertFails(updateDoc(userDoc, { levelExpiresAt: null }));
  });

  it('Part 2 Test: Deny normal user creating doc with role admin', async () => {
    const userId = 'user1';
    const context = testEnv.authenticatedContext(userId, { email: 'user@test.com', email_verified: true });
    const userDoc = doc(context.firestore(), 'users', userId);

    await assertFails(setDoc(userDoc, {
      uid: userId,
      email: 'user@test.com',
      role: 'admin'
    }));
  });

  it('Part 2 Test: Deny normal user reading systemShopAiKeys', async () => {
    const userId = 'user1';
    const context = testEnv.authenticatedContext(userId, { email: 'user@test.com', email_verified: true });
    const keyDoc = doc(context.firestore(), 'systemShopAiKeys', 'key1');

    await assertFails(getDoc(keyDoc));
  });

  it('Part 2 Test: Allow normal user updating displayName', async () => {
    const userId = 'user1';
    const context = testEnv.authenticatedContext(userId, { email: 'user@test.com', email_verified: true });
    const userDoc = doc(context.firestore(), 'users', userId);

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', userId), {
        uid: userId,
        email: 'user@test.com',
        role: 'user',
        displayName: 'Old Name'
      });
    });

    await assertSucceeds(updateDoc(userDoc, { displayName: 'New Name' }));
  });

  it('Payload 2: Deny creating user with mismatched UID', async () => {
    const context = testEnv.authenticatedContext('user1', { email: 'user@test.com', email_verified: true });
    const userDoc = doc(context.firestore(), 'users', 'user2');
    await assertFails(setDoc(userDoc, {
      uid: 'user2',
      email: 'user@test.com',
      role: 'user'
    }));
  });

  it('Payload 3: Deny API key creation with mismatched ownerId', async () => {
    const context = testEnv.authenticatedContext('user1', { email: 'user@test.com', email_verified: true });
    const keyDoc = doc(context.firestore(), 'apiKeys', 'key1');
    await assertFails(setDoc(keyDoc, {
      ownerId: 'user2',
      name: 'Key',
      value: 'secret',
      engine: 'gemini',
      createdAt: new Date()
    }));
  });

  it('Payload 8: Deny peer-to-peer user profile read', async () => {
    const context = testEnv.authenticatedContext('user1', { email: 'user1@test.com', email_verified: true });
    const otherUserDoc = doc(context.firestore(), 'users', 'user2');
    await assertFails(getDoc(otherUserDoc));
  });

  it('Pillar 0 check: Deny access to undefined collections', async () => {
    const context = testEnv.authenticatedContext('user1', { email: 'user@test.com', email_verified: true });
    const secretDoc = doc(context.firestore(), 'secrets', 'all');
    await assertFails(getDoc(secretDoc));
  });

  it('Payload 13: Deny Level 1 reading or writing own proxyEngine settings', async () => {
    const userId = 'lvl1user';
    const context = testEnv.authenticatedContext(userId, { email: 'lvl1@test.com', email_verified: true });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', userId), {
        uid: userId,
        email: 'lvl1@test.com',
        role: 'user',
        level: 1,
        isBlocked: false
      });
    });

    const settingsDoc = doc(context.firestore(), 'users', userId, 'settings', 'proxyEngine');
    await assertFails(getDoc(settingsDoc));
    await assertFails(setDoc(settingsDoc, {
      provider: 'shopaikey',
      baseUrl: 'https://api.shopaikey.com/v1',
      modelNormal: 'gpt-4.1-mini',
      modelDeep: '',
      modelLayout: '',
      modelOcr: '',
      modelReview: '',
      maxConcurrent: 6,
      updatedAt: serverTimestamp()
    }));
  });

  it('Payload 14: Allow Level 2 owner to read/write own proxyEngine settings and deny peer access', async () => {
    const userId = 'lvl2user';
    const peerId = 'peerlvl2';
    const ownerCtx = testEnv.authenticatedContext(userId, { email: 'lvl2@test.com', email_verified: true });
    const peerCtx = testEnv.authenticatedContext(peerId, { email: 'peer@test.com', email_verified: true });

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', userId), {
        uid: userId,
        email: 'lvl2@test.com',
        role: 'user',
        level: 2,
        levelExpiresAt: null,
        isBlocked: false
      });
      await setDoc(doc(ctx.firestore(), 'users', peerId), {
        uid: peerId,
        email: 'peer@test.com',
        role: 'user',
        level: 2,
        levelExpiresAt: null,
        isBlocked: false
      });
    });

    const ownerSettingsDoc = doc(ownerCtx.firestore(), 'users', userId, 'settings', 'proxyEngine');
    await assertSucceeds(setDoc(ownerSettingsDoc, {
      provider: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      modelNormal: 'openai/gpt-4.1-mini',
      modelDeep: '',
      modelLayout: '',
      modelOcr: '',
      modelReview: '',
      maxConcurrent: 8,
      updatedAt: serverTimestamp()
    }));
    await assertSucceeds(getDoc(ownerSettingsDoc));

    const peerAccessDoc = doc(peerCtx.firestore(), 'users', userId, 'settings', 'proxyEngine');
    await assertFails(getDoc(peerAccessDoc));
    await assertFails(setDoc(peerAccessDoc, {
      provider: 'shopaikey',
      baseUrl: 'https://api.shopaikey.com/v1',
      modelNormal: '',
      modelDeep: '',
      modelLayout: '',
      modelOcr: '',
      modelReview: '',
      maxConcurrent: 6,
      updatedAt: serverTimestamp()
    }));
  });

  it('Deny self-created profile with level 3 / levelExpiresAt / planId', async () => {
    const ctx = testEnv.authenticatedContext('u9', { email: 'u9@test.com', email_verified: true });
    const ref = doc(ctx.firestore(), 'users', 'u9');
    await assertFails(setDoc(ref, { uid: 'u9', email: 'u9@test.com', role: 'user', level: 3 }));
    await assertFails(setDoc(ref, { uid: 'u9', email: 'u9@test.com', role: 'user', level: 2, levelExpiresAt: '2099-01-01T00:00:00Z' }));
    await assertFails(setDoc(ref, { uid: 'u9', email: 'u9@test.com', role: 'user', planId: 'team' }));
  });

  it('Allow self-created normal profile', async () => {
    const ctx = testEnv.authenticatedContext('u8', { email: 'u8@test.com', email_verified: true });
    await assertSucceeds(setDoc(doc(ctx.firestore(), 'users', 'u8'), { uid: 'u8', email: 'u8@test.com', role: 'user', isBlocked: false }));
  });

  it('Deny profile whose email differs from the token email', async () => {
    const ctx = testEnv.authenticatedContext('u7', { email: 'u7@test.com', email_verified: true });
    await assertFails(setDoc(doc(ctx.firestore(), 'users', 'u7'), { uid: 'u7', email: 'someone@else.com', role: 'user' }));
  });

  it('Primary admin email WITHOUT verification is not admin', async () => {
    const ctx = testEnv.authenticatedContext('fake', { email: 'mrihachnach@gmail.com', email_verified: false });
    await assertFails(getDoc(doc(ctx.firestore(), 'systemShopAiKeys', 'k1')));
  });

  it('Admin (Level 5) cannot read system keys from the browser', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'adm2'), { uid: 'adm2', email: 'adm2@test.com', role: 'admin' });
      await setDoc(doc(ctx.firestore(), 'systemShopAiKeys', 'k1'), { value: 'sk-secret-1234567890', isActive: true });
    });
    const ctx = testEnv.authenticatedContext('adm2', { email: 'adm2@test.com', email_verified: true });
    await assertFails(getDoc(doc(ctx.firestore(), 'systemShopAiKeys', 'k1')));
  });

  it('Nobody but the owner can read an API key (admin included)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'adm3'), { uid: 'adm3', email: 'adm3@test.com', role: 'admin' });
      await setDoc(doc(ctx.firestore(), 'apiKeys', 'key1'), { ownerId: 'owner1', name: 'k', value: 'AIzaSecretSecretSecret', engine: 'gemini', createdAt: 'x' });
    });
    const adminCtx = testEnv.authenticatedContext('adm3', { email: 'adm3@test.com', email_verified: true });
    await assertFails(getDoc(doc(adminCtx.firestore(), 'apiKeys', 'key1')));
    const ownerCtx = testEnv.authenticatedContext('owner1', { email: 'o@test.com', email_verified: true });
    await assertSucceeds(getDoc(doc(ownerCtx.firestore(), 'apiKeys', 'key1')));
  });

  it('Deputy (Level 4) can set level of a member but not role, and not touch admins', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'dep1'), { uid: 'dep1', email: 'dep1@test.com', role: 'deputy' });
      await setDoc(doc(ctx.firestore(), 'users', 'mem1'), { uid: 'mem1', email: 'mem1@test.com', role: 'user', level: 1 });
      await setDoc(doc(ctx.firestore(), 'users', 'adm4'), { uid: 'adm4', email: 'adm4@test.com', role: 'admin' });
    });
    const ctx = testEnv.authenticatedContext('dep1', { email: 'dep1@test.com', email_verified: true });
    const db = ctx.firestore();
    await assertSucceeds(updateDoc(doc(db, 'users', 'mem1'), { level: 2, levelExpiresAt: null, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db, 'users', 'mem1'), { role: 'deputy' }));
    await assertFails(updateDoc(doc(db, 'users', 'mem1'), { level: 4 }));
    await assertFails(updateDoc(doc(db, 'users', 'adm4'), { isBlocked: true }));
    await assertFails(getDoc(doc(db, 'systemShopAiKeys', 'k1')));
  });

  it('Non-primary admin cannot grant Level 5', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'adm5'), { uid: 'adm5', email: 'adm5@test.com', role: 'admin' });
      await setDoc(doc(ctx.firestore(), 'users', 'mem2'), { uid: 'mem2', email: 'mem2@test.com', role: 'user' });
    });
    const db = testEnv.authenticatedContext('adm5', { email: 'adm5@test.com', email_verified: true }).firestore();
    await assertSucceeds(updateDoc(doc(db, 'users', 'mem2'), { role: 'deputy' }));
    await assertFails(updateDoc(doc(db, 'users', 'mem2'), { role: 'admin' }));
  });

  it('Level 1 daily counters can only go up within the same day', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'm3'), { uid: 'm3', email: 'm3@test.com', role: 'user' });
      await setDoc(doc(ctx.firestore(), 'users', 'm3', 'dailyUsage', '2026-12-12'), { date: '2026-12-12', normal: 50, layout: 10, summary: 5 });
    });
    const db = testEnv.authenticatedContext('m3', { email: 'm3@test.com', email_verified: true }).firestore();
    const ref = doc(db, 'users', 'm3', 'dailyUsage', '2026-12-12');
    await assertSucceeds(setDoc(ref, { date: '2026-12-12', normal: 51, layout: 10, summary: 5 }));
    await assertFails(setDoc(ref, { date: '2026-12-12', normal: 0, layout: 0, summary: 0 }));
    // Đổi trường date để lách cũng bị chặn
    await assertFails(setDoc(ref, { date: 'x', normal: 0 }));
  });

  it('Level 1 can save cloud translations for at most 5 pages per account', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'l1'), { uid: 'l1', email: 'l1@test.com', role: 'user', level: 1 });
      await setDoc(doc(ctx.firestore(), 'users', 'l2'), { uid: 'l2', email: 'l2@test.com', role: 'user', level: 2, levelExpiresAt: null });
    });
    const page = { content: 'x', status: 'success', updatedAt: serverTimestamp() };
    const db1 = testEnv.authenticatedContext('l1', { email: 'l1@test.com', email_verified: true }).firestore();
    const quota = doc(db1, 'users/l1/cloudQuota/pages');
    // chưa có suất → không lưu được
    await assertFails(setDoc(doc(db1, 'users/l1/documents/d1/pages', '3'), page));
    await assertSucceeds(setDoc(quota, { pages: ['d1/3', 'd1/7', 'd2/1', 'd2/2', 'd3/9'] }));
    await assertSucceeds(setDoc(doc(db1, 'users/l1/documents/d1/pages', '3'), page));
    await assertSucceeds(setDoc(doc(db1, 'users/l1/documents/d1/pages', 'layout-7~1'), page));
    await assertFails(setDoc(doc(db1, 'users/l1/documents/d1/pages', '8'), page));
    // không thêm được suất thứ 6, không xoá bớt để lấy suất mới
    await assertFails(setDoc(quota, { pages: ['d1/3', 'd1/7', 'd2/1', 'd2/2', 'd3/9', 'd1/8'] }));
    await assertFails(setDoc(quota, { pages: ['d1/8'] }));
    const db2 = testEnv.authenticatedContext('l2', { email: 'l2@test.com', email_verified: true }).firestore();
    await assertSucceeds(setDoc(doc(db2, 'users/l2/documents/d1/pages', '250'), page));
  });

  it('v11.8: levelExpiresAt must be a timestamp — legacy/forged strings do not grant Level 2', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'ls'), { uid: 'ls', email: 'ls@test.com', role: 'user', level: 2, levelExpiresAt: 'not-a-date-at-all' });
      await setDoc(doc(ctx.firestore(), 'users', 'lp'), { uid: 'lp', email: 'lp@test.com', role: 'user', level: 2, levelExpiresAt: Timestamp.fromDate(new Date(Date.now() - 86400000)) });
      await setDoc(doc(ctx.firestore(), 'users', 'lf'), { uid: 'lf', email: 'lf@test.com', role: 'user', level: 2, levelExpiresAt: Timestamp.fromDate(new Date(Date.now() + 86400000)) });
    });
    const page = { content: 'x', status: 'success', updatedAt: serverTimestamp() };
    for (const [uid, ok] of [['ls', false], ['lp', false], ['lf', true]] as const) {
      const db = testEnv.authenticatedContext(uid, { email: `${uid}@test.com`, email_verified: true }).firestore();
      const w = setDoc(doc(db, `users/${uid}/documents/d1/pages`, '99'), page);
      if (ok) await assertSucceeds(w); else await assertFails(w);
    }
  });

  it('v11.11: admin (Level 5) can read/edit/delete any user\'s documents; deputy cannot', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'own'), { uid: 'own', email: 'own@test.com', role: 'user', level: 2, levelExpiresAt: null });
      await setDoc(doc(ctx.firestore(), 'users/own/documents/d1'), { name: 'a.pdf', ownerId: 'own', downloadUrl: '', createdAt: 'x' });
      await setDoc(doc(ctx.firestore(), 'users/own/documents/d1/pages/1'), { content: 'secret', status: 'success', updatedAt: 'x' });
    });
    const adb = testEnv.authenticatedContext('adminX', { email: 'hoanghiep1296@gmail.com', email_verified: true }).firestore();
    await assertSucceeds(getDoc(doc(adb, 'users/own/documents/d1')));
    await assertSucceeds(getDoc(doc(adb, 'users/own/documents/d1/pages/1')));
    await assertSucceeds(setDoc(doc(adb, 'users/own/documents/d1/pages/1'), { content: 'x', status: 'success', updatedAt: serverTimestamp() }));
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'dep'), { uid: 'dep', email: 'dep@test.com', role: 'deputy', level: 1 });
    });
    const ddb = testEnv.authenticatedContext('dep', { email: 'dep@test.com', email_verified: true }).firestore();
    await assertFails(getDoc(doc(ddb, 'users/own/documents/d1/pages/1')));
    await assertSucceeds(deleteDoc(doc(adb, 'users/own/documents/d1/pages/1')));
  });

});
