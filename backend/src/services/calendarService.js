/**
 * Google Calendar Integration Service
 * =====================================
 * Handles OAuth token exchange and calendar CRUD operations.
 *
 * Environment Variables Required:
 *   GOOGLE_CLIENT_ID
 *   GOOGLE_CLIENT_SECRET
 *   GOOGLE_REDIRECT_URI
 */

const { google } = require('googleapis');

class CalendarService {
  constructor(pool) {
    this.pool = pool;
    this.oauth2Client = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3001/api/public/google/callback'
    );
  }

  /**
   * Generate Google OAuth URL for user to authorize calendar access
   */
  getAuthUrl(userId) {
    return this.oauth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: [
        'https://www.googleapis.com/auth/calendar',
        'https://www.googleapis.com/auth/calendar.events',
      ],
      state: userId,   // passed back in callback to link to user
      prompt: 'consent',
    });
  }

  /**
   * Exchange auth code for tokens and store them
   */
  async handleCallback(code, userId) {
    const { tokens } = await this.oauth2Client.getToken(code);
    this.oauth2Client.setCredentials(tokens);

    // Store tokens in DB
    await this.pool.query(`
      INSERT INTO calendar_integrations (user_id, provider, access_token, refresh_token, expires_at, calendar_id)
      VALUES ($1, 'google', $2, $3, $4, 'primary')
      ON CONFLICT (user_id, provider) DO UPDATE
        SET access_token = EXCLUDED.access_token,
            refresh_token = EXCLUDED.refresh_token,
            expires_at = EXCLUDED.expires_at
    `, [userId, tokens.access_token, tokens.refresh_token, new Date(tokens.expiry_date)]);

    return tokens;
  }

  /**
   * Get authenticated OAuth client for a user
   */
  async getClientForUser(userId) {
    const { rows } = await this.pool.query(
      `SELECT * FROM calendar_integrations WHERE user_id = $1 AND provider = 'google'`,
      [userId]
    );
    if (!rows.length) throw new Error('Google Calendar not connected');

    const integration = rows[0];
    const client = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      process.env.GOOGLE_REDIRECT_URI
    );
    client.setCredentials({
      access_token: integration.access_token,
      refresh_token: integration.refresh_token,
    });

    // Auto-refresh if expired
    client.on('tokens', async (tokens) => {
      if (tokens.access_token) {
        await this.pool.query(
          `UPDATE calendar_integrations SET access_token=$1, expires_at=$2 WHERE user_id=$3 AND provider='google'`,
          [tokens.access_token, new Date(tokens.expiry_date), userId]
        );
      }
    });

    return client;
  }

  /**
   * Create calendar event for a scheduled appointment
   */
  async createEvent(userId, appointment, guestEmail) {
    try {
      const client = await this.getClientForUser(userId);
      const calendar = google.calendar({ version: 'v3', auth: client });

      const event = {
        summary: `Meeting with ${appointment.guest_name}`,
        description: appointment.notes || '',
        start: {
          dateTime: appointment.scheduled_start,
          timeZone: appointment.timezone,
        },
        end: {
          dateTime: appointment.scheduled_end,
          timeZone: appointment.timezone,
        },
        attendees: [
          { email: guestEmail },
        ],
        conferenceData: {
          createRequest: {
            requestId: appointment.id,
            conferenceSolutionKey: { type: 'hangoutsMeet' },
          },
        },
        reminders: {
          useDefault: false,
          overrides: [
            { method: 'email', minutes: 24 * 60 },
            { method: 'popup', minutes: 15 },
          ],
        },
      };

      const response = await calendar.events.insert({
        calendarId: 'primary',
        resource: event,
        conferenceDataVersion: 1,
        sendUpdates: 'all',
      });

      // Store Google event ID for future updates/deletes
      await this.pool.query(
        `UPDATE appointments SET google_event_id = $1, meeting_link = $2 WHERE id = $3`,
        [
          response.data.id,
          response.data.conferenceData?.entryPoints?.[0]?.uri || null,
          appointment.id,
        ]
      );

      return response.data;
    } catch (error) {
      console.error('Google Calendar createEvent error:', error.message);
      // Don't throw — calendar sync failure should not block booking confirmation
    }
  }

  /**
   * Delete calendar event when appointment is cancelled
   */
  async deleteEvent(userId, googleEventId) {
    try {
      const client = await this.getClientForUser(userId);
      const calendar = google.calendar({ version: 'v3', auth: client });
      await calendar.events.delete({ calendarId: 'primary', eventId: googleEventId, sendUpdates: 'all' });
    } catch (error) {
      console.error('Google Calendar deleteEvent error:', error.message);
    }
  }

  /**
   * Get busy times from Google Calendar to check real availability
   */
  async getBusySlots(userId, timeMin, timeMax) {
    try {
      const client = await this.getClientForUser(userId);
      const calendar = google.calendar({ version: 'v3', auth: client });
      const response = await calendar.freebusy.query({
        resource: {
          timeMin: timeMin.toISOString(),
          timeMax: timeMax.toISOString(),
          items: [{ id: 'primary' }],
        },
      });
      return response.data.calendars.primary.busy;
    } catch (error) {
      console.error('getBusySlots error:', error.message);
      return [];
    }
  }
}

module.exports = CalendarService;
