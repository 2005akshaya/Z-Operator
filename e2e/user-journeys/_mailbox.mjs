import net from 'node:net';

// Test-only loopback SMTP sink. No relay, disk storage or token logging.
export async function startMailbox() {
  const inbox = new Map();
  const smtp = net.createServer(socket => {
    let data = false, buffer = '', body = '';
    socket.setEncoding('utf8');
    socket.on('error', () => socket.destroy());
    socket.write('220 localhost ESMTP\r\n');
    socket.on('data', chunk => {
      buffer += chunk;
      while (buffer.includes('\r\n')) {
        const end = buffer.indexOf('\r\n');
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data && line !== '.') {
          body += line + '\n';
          continue;
        }
        if (data) {
          const recipient = body.match(/^To: (.*)$/im)?.[1]?.trim();
          const invite = body.match(/^Invitation token: (\S+)$/m)?.[1];
          const verify = body.match(/verification token is:\n(\S+)/i)?.[1];
          const reset = body.match(/password reset token is:\n(\S+)/i)?.[1];
          if (recipient && (invite || verify || reset)) {
            const key = recipient + '/' + (invite ? 'invite' : verify ? 'verify' : 'reset');
            inbox.set(key, [...(inbox.get(key) ?? []), invite || verify || reset]);
          }
          data = false;
          body = '';
        } else if (/^DATA$/i.test(line)) {
          data = true;
          socket.write('354 Continue\r\n');
          continue;
        } else if (/^QUIT$/i.test(line)) {
          return socket.end('221 Bye\r\n');
        }
        socket.write('250 OK\r\n');
      }
    });
  });
  await new Promise((resolve, reject) => smtp.once('error', reject).listen(0, '127.0.0.1', resolve));
  smtp.unref();
  return {
    port: smtp.address().port,
    take(email, kind) {
      const key = email + '/' + kind;
      const messages = inbox.get(key) ?? [];
      inbox.delete(key);
      if (messages.length !== 1) throw new Error('Expected exactly one ' + kind + ' message');
      return messages[0];
    },
    close() {
      inbox.clear();
      smtp.close();
    },
  };
}
