import mongoose from 'mongoose';

// What a wallet transaction can point at (#89 "related request or payment").
export const WALLET_RELATED_TYPES = Object.freeze(['EXTRA_HOURS_CHARGE']);

const walletTransactionSchema = new mongoose.Schema(
  {
    walletId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Wallet',
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    // Always positive; `type` says which way the money moved.
    amount: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isFinite(value) && value > 0,
        message: 'Wallet transaction amounts must be positive; use type for the direction',
      },
    },
    type: {
      type: String,
      enum: ['credit', 'debit'],
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    referenceId: {
      type: String,
    },
    // The wallet balance once this transaction was applied (#89 "resulting balance").
    // Older records written before this field existed have no value.
    balanceAfter: {
      type: Number,
      min: 0,
    },
    relatedType: {
      type: String,
      enum: [...WALLET_RELATED_TYPES, null],
      default: null,
    },
    relatedId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
  },
  { timestamps: true }
);

walletTransactionSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model('WalletTransaction', walletTransactionSchema);
