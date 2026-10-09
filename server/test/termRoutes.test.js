import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import termRoutes from '../routes/termRoutes.js';
import { authenticate } from '../config/authMiddleware.js';
import User, { ROLES } from '../models/userModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import AcademicTerm from '../models/termModel.js';

test('term reads accept every authenticated role while all writes require an administrator', async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'term-route-test-secret';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  const userId = String(new mongoose.Types.ObjectId());
  const term = new AcademicTerm({
    name: 'Winter 2027', termStart: '2027-01-01', termEnd: '2027-06-01',
    teachingStart: '2027-01-15', teachingEnd: '2027-05-15',
    advisingStart: '2027-02-01', advisingEnd: '2027-03-01',
    scheduleSwapStart: '2027-02-15', scheduleSwapEnd: '2027-03-15',
  });
  let user;
  t.mock.method(User, 'findById', () => ({ select: async () => user }));
  t.mock.method(AcademicTerm, 'find', () => ({ sort: async () => [term] }));
  t.mock.method(AcademicTerm, 'findOne', async () => term);
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => ({}));
  t.mock.method(AcademicTerm.prototype, 'save', async function () { return this; });
  t.mock.method(AcademicTerm, 'create', async (value) => new AcademicTerm(value));
  t.mock.method(AcademicTerm, 'init', async () => AcademicTerm);
  t.mock.method(AcademicTerm, 'updateMany', async () => {});
  t.mock.method(term, 'save', async () => term);
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (work) => work(), endSession: async () => {},
  }));
  const token = jwt.sign({ sub: userId, ver: 0 }, process.env.JWT_SECRET);
  function request(method, path, role, authorization = `Bearer ${token}`) {
    user = { _id: userId, role, isActive: true, tokenVersion: 0 };
    return new Promise((resolve, reject) => {
      const res = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; resolve(this); return this; },
        end() { resolve(this); return this; },
      };
      const req = {
        method, url: path,
        body: method === 'POST' ? term.toObject() : { isActive: true },
        get: () => authorization,
      };
      if (method === 'POST') {
        for (const key of ['_id', 'isActive', 'isArchived']) delete req.body[key];
      }
      Promise.resolve(authenticate(req, res, () => {
        termRoutes.handle(req, res, (error) => {
          if (error) reject(error);
          else reject(new Error('Route did not handle request'));
        });
      })).catch(reject);
    });
  }
  for (const role of ROLES) {
    assert.equal((await request('GET', '/', role)).statusCode, 200, role);
    assert.equal((await request('GET', `/${term._id}`, role)).statusCode, 200, role);
    if (role !== 'administrator') {
      for (const method of ['POST', 'PATCH', 'DELETE']) {
        assert.equal((await request(method, method === 'POST' ? '/' : `/${term._id}`, role)).statusCode, 403);
      }
    }
  }
  for (const path of ['/', `/${term._id}`]) {
    assert.equal((await request('GET', path, undefined, '')).statusCode, 401);
    assert.equal((await request('GET', path, undefined, 'Bearer invalid')).statusCode, 401);
  }
  assert.equal((await request('POST', '/', 'administrator')).statusCode, 201);
  assert.equal((await request('PATCH', `/${term._id}`, 'administrator')).statusCode, 200);
  assert.equal((await request('DELETE', `/${term._id}`, 'administrator')).statusCode, 204);
  // Verify the actual mount uses the same authentication chain without a role gate.
  const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /app\.use\('\/api\/terms', authenticate, termRoutes\)/);
});
