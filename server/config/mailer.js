import nodemailer from 'nodemailer';

let transporter;

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD,
      },
    });
  }
  return transporter;
}

export async function sendMail({ to, subject, text }) {
  await getTransporter().sendMail({
    from: `ACL Advising System <${process.env.GMAIL_USER}>`,
    to,
    subject,
    text,
  });
}
