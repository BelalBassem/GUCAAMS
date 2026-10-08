import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import majorRoutes from '../routes/majorRoutes.js';
import User, { ROLES } from '../models/userModel.js';
import Major from '../models/majorModel.js';

test('major lookup permits active coordinators and administrators and retains authentication and query validation', async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'major-route-test-secret';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  const userId = String(new mongoose.Types.ObjectId());
  const facultyId = String(new mongoose.Types.ObjectId());
  const majors = [{ _id: String(new mongoose.Types.ObjectId()), name: 'Computer Science and Engineering',
    faculty: { _id: facultyId, name: 'Media Engineering and Technology' } }];
  let user;
  t.mock.method(User, 'findById', () => ({ select: async () => user }));
  const find = t.mock.method(Major, 'find', (filter) => {
    assert.deepEqual(filter, filter.faculty ? { faculty: facultyId } : {});
    return {
      populate(options) {
        assert.deepEqual(options, { path: 'faculty', select: 'name' });
        return this;
      },
      async sort(options) { assert.deepEqual(options, { name: 1 }); return majors; },
    };
  });
  const token = jwt.sign({ sub: userId, ver: 0 }, process.env.JWT_SECRET);

  function request({ role = 'coordinator', query = {}, authorization = `Bearer ${token}`, account = {} } = {}) {
    user = { _id: userId, role, isActive: true, tokenVersion: 0, ...account };
    return new Promise((resolve, reject) => {
      const res = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; resolve(this); return this; },
      };
      const req = { method: 'GET', url: '/', query, get: () => authorization };
      majorRoutes.handle(req, res, (error) => reject(error ?? new Error('Major route did not handle request')));
    });
  }

  for (const role of ['coordinator', 'administrator']) {
    const result = await request({ role });
    assert.equal(result.statusCode, 200, role);
    assert.deepEqual(result.body, { majors });
  }
  const filtered = await request({ query: { facultyId } });
  assert.equal(filtered.statusCode, 200);
  assert.deepEqual(filtered.body, { majors });
  assert.equal(find.mock.callCount(), 3);

  for (const role of ROLES.filter((value) => !['administrator', 'coordinator'].includes(value))) {
    assert.equal((await request({ role })).statusCode, 403, role);
  }
  for (const authorization of ['', 'Bearer invalid']) {
    assert.equal((await request({ authorization })).statusCode, 401);
  }
  assert.equal((await request({ account: { isActive: false } })).statusCode, 403);
  assert.equal((await request({ account: { tokenVersion: 1 } })).statusCode, 401);
  assert.equal((await request({ query: { facultyId: 'invalid' } })).statusCode, 400);
  assert.equal((await request({ query: { unsupported: 'value' } })).statusCode, 400);
  assert.equal(find.mock.callCount(), 3, 'Rejected requests must not query majors');

  // Exercise the router without server bootstrap; ensure the production mount
  // does not add an administrator gate before the router's own authorization.
  const source = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(source, /app\.use\('\/api\/majors', majorRoutes\)/);
});
