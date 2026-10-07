// Preload for explicitly selected unit tests. Any accidental database connection
// fails immediately; missing model mocks fail instead of buffering writes.
import mongoose from 'mongoose';
import { mock } from 'node:test';

mongoose.set('bufferCommands', false);
const denied = () => { throw new Error('Database access is forbidden in these unit tests'); };
mock.method(mongoose, 'connect', denied);
mock.method(mongoose, 'createConnection', denied);
mock.method(mongoose.connection, 'openUri', denied);
