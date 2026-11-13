import mongoose from 'mongoose';
import dotenv from 'dotenv';
import User from '../models/userModel.js';
import Major from '../models/majorModel.js';
import Wallet from '../models/walletModel.js';
import WalletTransaction from '../models/walletTransactionModel.js';

dotenv.config();

async function seed() {
  try {
    console.log('Connecting to MongoDB...');

    let uri = process.env.MONGO_URL;
    if (!uri) {
      throw new Error('MONGODB_URI is not defined in .env file');
    }

    // Ensure we are connecting to the 'test' database specifically
    const dbName = 'test';
    const connectionUri = uri.includes('/')
      ? uri.replace(/\/[^/]*(\?.*)?$/, `/${dbName}$1`)
      : `${uri}/${dbName}`;

    await mongoose.connect(connectionUri);
    console.log(`Connected successfully to database: ${dbName}`);

    // Use the already existing mock user provided
    const targetEmail = 'mariam.ahmed@student.guc.edu.eg';
    let user = await User.findOne({ email: targetEmail });

    if (!user) {
      const major = await Major.findOne({ name: 'Computer Science and Engineering' }).select('_id');
      if (!major) throw new Error('Computer Science and Engineering major was not found');
      console.log(`User ${targetEmail} not found in test database. Creating it now...`);
      user = await User.create({
        fullName: 'Mariam Ahmed',
        email: targetEmail,
        password: 'password123', // The password in the provided mock was already hashed,
                                 // but creating it via User.create will hash it again.
                                 // Use 'password123' for login if created here.
        role: 'normal_student',
        studentId: '61-13390',
        isActive: true,
        academicStanding: 'Good Standing',
        currentSemester: 5,
        major: major._id,
        scheduleStatus: 'Swap Request Open',
      });
    }
    console.log(`User ready: ${user.email} (ID: ${user._id})`);

    // 2. Dummy transactions. Amounts are always positive; the type gives the direction.
    // Each one stores the balance it leaves, and the wallet ends on the last balanceAfter,
    // so the stored balance always equals the history.
    const dummyEntries = [
      { amount: 1000, type: 'credit', description: 'Initial Account Funding' },
      { amount: 150, type: 'debit', description: 'Course Registration Fee' },
      { amount: 50, type: 'debit', description: 'Student Activity Fee' },
      { amount: 200, type: 'credit', description: 'Academic Excellence Scholarship' },
      { amount: 30, type: 'debit', description: 'Printing Services' },
    ];
    let runningBalance = 0;
    const firstDate = Date.now() - dummyEntries.length * 24 * 60 * 60 * 1000;
    const timeline = dummyEntries.map((entry, index) => {
      runningBalance += entry.type === 'credit' ? entry.amount : -entry.amount;
      const at = new Date(firstDate + index * 24 * 60 * 60 * 1000);
      return { ...entry, balanceAfter: runningBalance, createdAt: at, updatedAt: at };
    });

    let wallet = await Wallet.findOne({ userId: user._id });
    if (!wallet) {
      console.log('Creating wallet...');
      wallet = await Wallet.create({ userId: user._id, balance: runningBalance, currency: 'EGP' });
    } else {
      // Reset balance for consistent testing
      wallet.balance = runningBalance;
      await wallet.save();
    }
    console.log(`Wallet ready. Balance set to: ${wallet.balance} ${wallet.currency}`);

    // 3. Setup Transactions for this specific user
    console.log('Cleaning old dummy transactions and adding new ones...');
    await WalletTransaction.deleteMany({ userId: user._id });

    const dummyTransactions = timeline.map((entry) => ({ walletId: wallet._id, userId: user._id, ...entry }));
    // timestamps:false keeps the explicit dates, so the history has a real order.
    await WalletTransaction.insertMany(dummyTransactions, { timestamps: false });
    console.log(`${dummyTransactions.length} transactions added successfully!`);

    console.log('\n==================================================');
    console.log('✅ TEST DATA SUCCESSFULLY SEEDED IN "test" DATABASE');
    console.log(`Target User: ${targetEmail}`);
    console.log('--------------------------------------------------');
    console.log('You can now login with this user in Postman to test');
    console.log('the Wallet Balance and History endpoints.');
    console.log('==================================================\n');

  } catch (error) {
    console.error('❌ Error seeding data:', error);
  } finally {
    await mongoose.connection.close();
    process.exit();
  }
}

seed();
