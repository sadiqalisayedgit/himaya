"use client";
// HIMAYA-FIXTURE: INJ-01 (stored XSS: comments any member saved are shown to everyone as raw HTML)
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/browser";

type Comment = { id: string; body: string };

export default function Comments({ postId }: { postId: string }) {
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
        <li key={c.id} dangerouslySetInnerHTML={{ __html: c.body }} />
      ))}
    </ul>
  );
}
