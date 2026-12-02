"use client";
// Look-alike, must NOT be flagged: the same comments, cleaned before they're shown as HTML.
import { useEffect, useState } from "react";
import DOMPurify from "isomorphic-dompurify";
import { createClient } from "@/lib/supabase/browser";

type Comment = { id: string; body: string };

export default function SafeComments({ postId }: { postId: string }) {
  const [comments, setComments] = useState<Comment[]>([]);
  useEffect(() => {
    const supabase = createClient();
    supabase
      .from("comments")
      .select("id, body")
      .eq("post_id", postId)
      .then(({ data }) => setComments(data ?? []));
  }, [postId]);
  return (
    <ul>
      {comments.map((c) => (
        <li key={c.id} dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(c.body) }} />
      ))}
    </ul>
  );
}
