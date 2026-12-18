import { requireAdmin, isFullAdmin } from "@/lib/auth";
import { TopNav } from "@/components/TopNav";
import { Footer } from "@/components/Footer";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();
  const full = isFullAdmin(user);
  return (
    <div className="flex min-h-screen flex-col">
      <TopNav
        home="/admin"
        email={user.email}
        roleLabel={full ? "Admin" : "Admin · Read-only"}
        compact
        // Same items for full and read-only admins; the pages themselves stay read-only
        // (e.g. ＋ New shows a read-only notice).
        items={[
          { href: "/admin", label: "Overview" },
          { href: "/admin/compose", label: "＋ New" },
          { label: "Posts", items: [
            { href: "/admin/my-posts", label: "My posts" },
            { href: "/admin/schedule", label: "Schedule" },
            { href: "/admin/tasks", label: "Tasks" },
          ] },
          { href: "/admin/events", label: "Events" },
          { href: "/admin/assets", label: "Assets" },
          { label: "Reminders", items: [
            { href: "/admin/reminders", label: "Reminders" },
            { href: "/admin/teams", label: "Teams" },
          ] },
          { label: "People", items: [
            { href: "/admin/staff", label: "Staff" },
            { href: "/admin/tickets", label: "Tickets" },
          ] },
          { label: "Settings", items: [
            { href: "/admin/data-source", label: "Source" },
            { href: "/admin/lists", label: "Lists" },
            { href: "/admin/asset-reminders", label: "Assets reminders" },
            { href: "/admin/archive", label: "Archive" },
            { href: "/admin/history", label: "History" },
            { href: "/admin/comms", label: "Comms" },
          ] },
        ]}
      />
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}
