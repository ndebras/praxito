import BookmarkAddOutlinedIcon from "@mui/icons-material/BookmarkAddOutlined";
import ShareIcon from "@mui/icons-material/Share";
import { Button, Stack, Typography } from "@mui/material";
import { useState } from "react";
import { bookmarkletCode } from "../tasks/share";
import { SettingsSection } from "./SettingsSection";

/** How to send a page to Praxito (SAI-08): a bookmark on a computer, the Share menu on Android. */
export function ShareSettings() {
  const [copied, setCopied] = useState(false);
  const code = bookmarkletCode(window.location.origin);
  return (
    <SettingsSection
      id="share"
      title="Add from a web page"
      icon={<ShareIcon />}
      description="Send the page you are reading to quick add, as a link with its title. Nothing is added until you confirm."
    >
      <Typography variant="subtitle2" component="h3">
        On a computer
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Drag this button to the bookmarks bar of your browser, then click it on any page. Or copy its code and paste it as the address of a new bookmark.
      </Typography>
      <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: "wrap" }}>
        <Button
          variant="outlined"
          startIcon={<BookmarkAddOutlinedIcon />}
          // React refuses a javascript: address, which is what a bookmarklet is.
          ref={(link: HTMLAnchorElement | null) => link?.setAttribute("href", code)}
          component="a"
          role="link"
          onClick={(event) => event.preventDefault()}
          sx={{ cursor: "grab" }}
        >
          Add to Praxito
        </Button>
        <Button
          onClick={async () => {
            await navigator.clipboard?.writeText(code);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy the code"}
        </Button>
      </Stack>
      <Typography variant="subtitle2" component="h3" sx={{ mt: 2.5 }}>
        On an Android phone
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Install Praxito from Chrome, then choose it in the Share menu of a page or an app. If it is not there, install it again. iPhones do not let web apps receive a page: copy its
        address and paste it in quick add.
      </Typography>
    </SettingsSection>
  );
}
