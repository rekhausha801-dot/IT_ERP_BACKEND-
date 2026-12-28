import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';

export interface WelcomeEmailPayload {
  to: string;
  employeeName: string;
  employeeCode: string;
  companyName: string;
  setupLink: string;
  loginUrl: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: nodemailer.Transporter | null = null;

  constructor(private readonly configService: ConfigService) {
    const host = this.configService.get<string>('SMTP_HOST');
    const port = Number(this.configService.get<string>('SMTP_PORT') ?? 587);
    const user = this.configService.get<string>('SMTP_USER');
    const pass = this.configService.get<string>('SMTP_PASSWORD');

    if (host && user && pass) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
      });
    } else {
      this.logger.warn(
        'SMTP credentials are not fully configured; emails will not be sent.',
      );
    }
  }

  async sendMail(opts: {
    to: string;
    subject: string;
    html: string;
    text?: string;
    fromName?: string;
  }) {
    if (!this.transporter) {
      throw new Error('SMTP transporter not configured');
    }
    const rawFrom =
      this.configService.get<string>('MAIL_FROM') ||
      this.configService.get<string>('SMTP_FROM') ||
      this.configService.get<string>('SMTP_USER');
    const senderName = opts.fromName || 'IT ERP';
    const from =
      rawFrom && !rawFrom.includes('<')
        ? `"${senderName}" <${rawFrom}>`
        : rawFrom;
    return this.transporter.sendMail({
      from,
      to: opts.to,
      subject: opts.subject,
      ...(opts.text ? { text: opts.text } : {}),
      html: opts.html,
    });
  }

  async sendEmployeeWelcomeEmail(
    payload: WelcomeEmailPayload,
  ): Promise<{ sent: boolean; error?: string }> {
    if (!this.transporter) {
      return { sent: false, error: 'SMTP is not configured' };
    }

    const from =
      this.configService.get<string>('SMTP_FROM') ??
      this.configService.get<string>('SMTP_USER') ??
      'noreply@erp.local';

    const subject = `Welcome to ${payload.companyName} – Your Employee Account`;
    const text = [
      `Dear ${payload.employeeName},`,
      '',
      `Welcome to ${payload.companyName}!`,
      'Your employee account has been successfully created.',
      '',
      'Your Login Details:',
      `Employee ID: ${payload.employeeCode}`,
      `Login Email: ${payload.to}`,
      `Company Name: ${payload.companyName}`,
      `Login URL: ${payload.loginUrl}`,
      '',
      'Please click the secure password setup link below to create your password:',
      payload.setupLink,
      '',
      'After setting your password, you can log in to the ERP system.',
      '',
      'Thank you,',
      'HR Management Team.',
    ].join('\n');

    try {
      await this.transporter.sendMail({
        from,
        to: payload.to,
        subject,
        text,
      });
      return { sent: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown SMTP error';
      this.logger.error(`Failed to send welcome email to ${payload.to}: ${message}`);
      return { sent: false, error: message };
    }
  }
}
