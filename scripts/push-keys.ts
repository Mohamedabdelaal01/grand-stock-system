/**
 * DECISIONS 94: make the VAPID key pair for phone notifications, once. Put both in Railway's
 * shared variables (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY). Changing them later turns every
 * phone off (people turn it on again from the system).
 */
import * as webpush from "web-push";

const k = webpush.generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${k.privateKey}`);
