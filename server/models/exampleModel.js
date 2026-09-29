import mongoose from 'mongoose';

const exampleSchema = new mongoose.Schema({
  name: String,
});

export default mongoose.model('Example', exampleSchema);
