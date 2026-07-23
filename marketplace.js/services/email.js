const fs = require('fs');
const path = require('path');
require('dotenv').config();

let nodemailer = null;
try {
  nodemailer = require('nodemailer');
} catch (e) {
  // If nodemailer is not installed, we fallback to mock
}

const LOG_FILE = path.join(__dirname, '..', 'data', 'emails.log');

async function sendEmail({ to, subject, html, text }) {
  if (process.env.SMTP_HOST && nodemailer) {
    try {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: parseInt(process.env.SMTP_PORT || '587', 10),
        secure: process.env.SMTP_SECURE === 'true',
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS
        }
      });
      await transporter.sendMail({
        from: process.env.SMTP_FROM || '"Marketplace" <noreply@marketplace.com>',
        to,
        subject,
        text,
        html
      });
      console.log(`[Email] Sent real email to ${to} with subject "${subject}"`);
      return;
    } catch (err) {
      console.error('[Email] Failed to send real email via SMTP:', err);
    }
  }

  // Fallback to mock email log file
  const emailLogEntry = `
========================================
TIMESTAMP: ${new Date().toISOString()}
TO: ${to}
SUBJECT: ${subject}
TEXT: ${text}
HTML:
${html}
========================================
`;
  try {
    fs.appendFileSync(LOG_FILE, emailLogEntry, 'utf8');
  } catch (err) {
    console.error('[Email] Failed to write mock email to log file:', err);
  }
  console.log(`[Mock Email] Sent to ${to}: "${subject}" (logged to data/emails.log)`);
}

async function sendBookingConfirmation(order, customer, merchant) {
  await sendEmail({
    to: customer.email,
    subject: `Booking Confirmed: ${order.service_title}`,
    text: `Hi ${customer.name},\n\nYour booking for "${order.service_title}" with ${merchant.name} is confirmed! The price is $${Number(order.price).toFixed(2)}.\n\nOrder ID: ${order.id}\nStatus: ${order.status}\n\nThank you for choosing Northstar Market!`,
    html: `
      <h2>Booking Confirmed!</h2>
      <p>Hi <strong>${customer.name}</strong>,</p>
      <p>Your booking for <strong>${order.service_title}</strong> with <strong>${merchant.name}</strong> is confirmed.</p>
      <p><strong>Details:</strong></p>
      <ul>
        <li><strong>Order ID:</strong> ${order.id}</li>
        <li><strong>Price:</strong> $${Number(order.price).toFixed(2)}</li>
        <li><strong>Status:</strong> ${order.status}</li>
      </ul>
      <p>Thank you for choosing Northstar Market!</p>
    `
  });

  await sendEmail({
    to: merchant.email,
    subject: `New Booking: ${order.service_title}`,
    text: `Hi ${merchant.name},\n\nYou have a new booking from ${customer.name} for "${order.service_title}".\n\nOrder ID: ${order.id}\nPrice: $${Number(order.price).toFixed(2)}\n\nPlease review it in your merchant dashboard.`,
    html: `
      <h2>New Booking Received</h2>
      <p>Hi <strong>${merchant.name}</strong>,</p>
      <p>You have a new booking for <strong>${order.service_title}</strong> from <strong>${customer.name}</strong>.</p>
      <p><strong>Details:</strong></p>
      <ul>
        <li><strong>Order ID:</strong> ${order.id}</li>
        <li><strong>Price:</strong> $${Number(order.price).toFixed(2)}</li>
        <li><strong>Customer Email:</strong> ${customer.email}</li>
      </ul>
      <p>Please review and manage this order in your merchant dashboard.</p>
    `
  });
}

async function sendBookingStatusUpdate(order, customer, merchant) {
  await sendEmail({
    to: customer.email,
    subject: `Booking Update: ${order.service_title}`,
    text: `Hi ${customer.name},\n\nYour booking for "${order.service_title}" with ${merchant.name} has been updated to "${order.status.toUpperCase()}".\n\nNotes from merchant: ${order.notes || 'None'}\n\nOrder ID: ${order.id}`,
    html: `
      <h2>Booking Status Updated</h2>
      <p>Hi <strong>${customer.name}</strong>,</p>
      <p>Your booking for <strong>${order.service_title}</strong> with <strong>${merchant.name}</strong> has been updated.</p>
      <p><strong>New Status:</strong> <span style="text-transform:uppercase; font-weight:bold;">${order.status}</span></p>
      <p><strong>Merchant Notes:</strong> ${order.notes || 'None'}</p>
      <p><strong>Order ID:</strong> ${order.id}</p>
    `
  });
}

async function sendDisputeNotification(order, customer, merchant, disputeReason) {
  // Notify admin (mock/general email)
  await sendEmail({
    to: 'admin@marketplace.com',
    subject: `Dispute Opened: Order ${order.id}`,
    text: `A dispute has been opened for order ${order.id} (${order.service_title}).\n\nCustomer: ${customer.name} (${customer.email})\nMerchant: ${merchant.name} (${merchant.email})\nReason: ${disputeReason}`,
    html: `
      <h2>Dispute Opened</h2>
      <p>A customer has opened a dispute on <strong>Order ${order.id}</strong> (<strong>${order.service_title}</strong>).</p>
      <p><strong>Customer:</strong> ${customer.name} (${customer.email})</p>
      <p><strong>Merchant:</strong> ${merchant.name} (${merchant.email})</p>
      <p><strong>Dispute Reason:</strong> ${disputeReason}</p>
      <p>Please review this dispute in the Admin Console.</p>
    `
  });
}

async function sendSuspensionNotification(user) {
  const statusStr = user.suspended ? 'suspended' : 'reinstated';
  await sendEmail({
    to: user.email,
    subject: `Account Status Update: ${statusStr.toUpperCase()}`,
    text: `Hi ${user.name},\n\nYour account has been ${statusStr} by the administrator. If you believe this is an error, please contact support.`,
    html: `
      <h2>Account Status Update</h2>
      <p>Hi <strong>${user.name}</strong>,</p>
      <p>Your account has been <strong>${statusStr}</strong> by the administrator.</p>
      <p>If you believe this is in error, please reply to this email to open a support case.</p>
    `
  });
}

module.exports = {
  sendEmail,
  sendBookingConfirmation,
  sendBookingStatusUpdate,
  sendDisputeNotification,
  sendSuspensionNotification
};
