import basicAuth  from 'express-basic-auth';

export const fncBasicAuth = basicAuth({
    users: {
        admin: process.env.BASIC_AUTH_PASSWORD
    },
    challenge: true,
    unauthorizedResponse: 'Unauthorized'
});