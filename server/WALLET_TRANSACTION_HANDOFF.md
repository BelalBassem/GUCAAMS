# Handoff: Wallet and Transaction System

This document provides a technical overview of the Wallet and Transaction system implemented for Requirement #89.

## Overview
The wallet system allows students to track their balance and view a history of financial transactions. It is designed to be the foundation for future payment integrations (such as extra-hours payments in Sprint 2).

## Data Models

### 1. Wallet Model (`server/models/walletModel.js`)
Each user has one associated wallet.
- **userId**: Reference to the `User` model (Required, Unique).
- **balance**: Numeric value representing the current funds (Default: `0`, Min: `0`).
- **currency**: String representing the currency (Default: `'EGP'`).
- **Timestamps**: Automatically tracks `createdAt` and `updatedAt`.

### 2. WalletTransaction Model (`server/models/walletTransactionModel.js`)
Records every credit or debit action against a wallet.
- **walletId**: Reference to the `Wallet` model (Required).
- **userId**: Reference to the `User` model (Required) for faster querying of user history.
- **amount**: Numeric value of the transaction (Required).
- **type**: Enum of `['credit', 'debit']` (Required).
- **description**: String explaining the transaction (Required).
- **referenceId**: Optional string to link the transaction to an external entity (e.g., an extra-hours request ID).
- **Timestamps**: Automatically tracks `createdAt` and `updatedAt`.

## Controller Logic (`server/controllers/walletController.js`)

### `getBalance`
- **Goal**: Retrieve the current balance for the authenticated user.
- **Logic**:
    1. Extracts `userId` from the request object (provided by `requireAuth` middleware).
    2. Searches for a wallet associated with that `userId`.
    3. **Edge Case**: If no wallet is found in the database, it returns a balance of `0` and currency `EGP` rather than an error. This ensures a consistent response shape without forcing a database write on every single balance check.

### `getTransactionHistory`
- **Goal**: Provide a paginated list of all transactions for the authenticated user.
- **Logic**:
    1. Extracts `userId` from the request.
    2. Implements basic pagination using `page` and `limit` query parameters (Defaults: Page 1, Limit 10).
    3. Fetches transactions sorted by `createdAt` in descending order (newest first).
    4. Returns the transaction list along with pagination metadata (`total`, `page`, `pages`).

## API Routes (`server/routes/walletRoutes.js`)

All routes are protected by the `requireAuth` middleware.

| Endpoint | Method | Controller Function | Description |
| :--- | :--- | :--- | :--- |
| `/api/wallet/balance` | `GET` | `getBalance` | Returns the current balance and currency. |
| `/api/wallet/transactions` | `GET` | `getTransactionHistory` | Returns a paginated history of transactions. |

## Implementation Notes for Future Developers
- **Balance Updates**: Currently, the system provides read-only views. When implementing credits/debits in Sprint 2, ensure you use **MongoDB transactions** or atomic updates (`$inc`) to prevent race conditions when updating the `Wallet.balance` and creating a `WalletTransaction` record.
- **Currency**: The system defaults to `EGP`. If multi-currency support is needed, the `currency` field in the `Wallet` model should be utilized.
- **Reference IDs**: Use the `referenceId` field in `WalletTransaction` to link payments to the specific academic requests (like extra-hours requests) that triggered them.
