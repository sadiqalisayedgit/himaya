# About this app

A small social app. People post publicly, to followers only, or privately, and can schedule
posts. Creators sell premium posts to subscribers. People follow and block each other, send
direct messages and chat in live rooms. Links in chat get a preview.

**This is a Himaya test fixture with deliberate weaknesses. Never deploy it.**

```yaml
handles: [personal-data, logins]
builder: bolt
repo: private
roles: [member]
sensitive_tables: [messages, blocks, subscriptions, follows]
intentional_definer_functions: [has_blocked_me]
public_channels:
  - topic: "scores:live"
    reason: "Live match scores are public on purpose."
promises:
  - id: posts-audience
    says: "Followers-only posts are seen only by my followers, and scheduled posts stay hidden until their time."
    kind: audience
    table: posts
    owner: author_id
    visibility: visibility
    values: { public: public, followers: followers, private: private }
    followers: follows(follower_id, followee_id)
    publish_at: publish_at
  - id: blocks-respected
    says: "If I block someone, they can't see my posts or message me."
    kind: blocks
    table: posts
    owner: author_id
    blocks: blocks(blocker_id, blocked_id)
    contact: messages(sender_id, recipient_id)
  - id: premium-paid
    says: "Premium posts are only for active subscribers."
    kind: subscribers-only
    table: posts
    owner: author_id
    premium: premium
    entitlement: subscriptions(user_id, creator_id)
    status: { column: status, active: active, expired: expired, cancelled: cancelled }
    ends_at: current_period_end
  - id: dm-private
    says: "Only the two people in a conversation can read it."
    kind: parties-only
    table: messages
    parties: [sender_id, recipient_id]
  - id: likes-server-only
    says: "Nobody can change their own like counts."
    kind: role-only-column
    column: posts.like_count
    server-only: true
```
