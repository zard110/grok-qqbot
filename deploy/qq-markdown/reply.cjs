'use strict';

// Also embedded into the supported QQBot bundle by install.cjs. Keep self-contained.
// Operates before the transport allocates a receipt. Never sends or retries anything.
function adaptGroupReply(body, options = {}) {
  const { markdownSupport, reference, exact, formatted } = options;
  const text = body.msg_type === 2 ? body.markdown?.content : body.content;
  if (![0, 2].includes(body.msg_type) || typeof text !== 'string' || !text ||
      body.keyboard || body.ark || body.media || body.card || body.embed ||
      (body.markdown && Object.keys(body.markdown).some(k => k !== 'content'))) return body;

  // An index comes from the native reply context, never from message text or msg_id.
  if (!body.message_reference && typeof reference === 'string' && /^REFIDX_[\w+/=-]{1,1024}$/.test(reference)) {
    body.message_reference = { message_id: reference };
  }
  // Keep native image, mention and command routes intact.
  if (formatted === undefined && /<qqbot-|<@!?[\w-]+>|!\[/i.test(text)) return body;
  const candidate = formatted === undefined ? text : formatted;
  const marked = typeof candidate === 'string' &&
    /^(?:#{1,2} |[-+] |\d+\. |> )|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https:\/\//mu.test(candidate);
  const literal = /^(?:\s*(?:\x60{3}|~{3}|\|)|diff --git |@@ |[+-]{3} )|^\s*:?-{3,}:?\s*\||<|!\[|\]\((?!https:\/\/)/imu;
  if (markdownSupport === true && !exact && marked && !literal.test(candidate)) {
    delete body.content;
    body.msg_type = 2;
    body.markdown = { content: candidate };
  } else {
    delete body.markdown;
    body.msg_type = 0;
    body.content = text;
  }
  return body;
}

// For custom bot.send() callers, use a trusted layout and a separate plain fallback.
// The calling application owns the target, native reference, authorization and receipts.
function replyFields(text, { markdown, markdownSupport = false, exact = false } = {}) {
  if (typeof text !== 'string' || !text.trim()) throw new TypeError('A plain text reply is required');
  const body = adaptGroupReply({ msg_type: 0, content: text }, {
    markdownSupport, exact, formatted: markdown ?? text
  });
  return body.msg_type === 2
    ? { msgType: 2, markdown: body.markdown }
    : { msgType: 0, content: body.content };
}

module.exports = { adaptGroupReply, replyFields };
