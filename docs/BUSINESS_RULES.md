# Business Rules

Confirmed rules for the system. These are the rules we already know; they may
be refined as the business clarifies details.

## BMR

- BMR is the unique account/profile identifier.
- One customer can have multiple BMRs.
- One BMR can have its own property, payment, and installment history.
- BMR remains the same after an ownership transfer.
- A cancelled BMR cannot be reactivated.
- A cancelled BMR's history must remain available.

## Installments

- Booking money is separate from installments.
- There are 50 monthly installments per BMR.
- The installment amount is fixed for a BMR.
- Booking money is not included in the 50 installments.
- Booking money can be adjusted against installments.
- Multiple installments can be paid at once.
- Payment automatically allocates to the appropriate installments.
- A customer cannot make a partial installment payment.
- Full early settlement is allowed.
- Development charge is separate from installments.
- Development charge can vary.
- Development charge can be paid once or through installments.

## Payments

Supported payment methods:

- Cash
- Cheque
- Mobile Banking
- Bank

Payment information may include:

- Bank
- Account information
- Transaction / reference number
- Cheque information

### Payment lifecycle

- Payments must never be physically deleted.
- A deleted payment becomes `CANCELLED` and remains in history.
- If a cheque bounces, the payment becomes `BOUNCED`, and the related
  installment allocations must be reversed safely while keeping the original
  payment record.

## Ownership

- Ownership transfer keeps the same BMR.
- Previous owner information remains.
- New owner information is added.
- Transfer documents remain stored.
- Ownership history must remain available.

## Documents

- Supported file types: JPG, PNG, PDF.
- Maximum file size: 5 MB.
- Documents must support versioning.

## Security

- Admin controls the system.
- Important changes must be recorded in an audit history.
- Deleted records should be recoverable for 90 days.
- Customer information must not be publicly accessible.
