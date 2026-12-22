<?php
/** Run with: php scripts/activity-link-preview.test.php [--snippet] (no WordPress needed). */
define('ABSPATH', __DIR__);
define('REST_REQUEST', true);
define('DAY_IN_SECONDS', 86400);
$metadata = array();
$transients = array();
$remote_html = '<title>Reef research</title><meta property="og:description" content="A reef &amp; its fish">';
$remote_calls = 0;
function add_filter() {}
function add_action() {}
function apply_filters($name, $value) { return $value; }
function bp_activity_get_meta($id, $key, $single = true) { global $metadata; return isset($metadata[$id][$key]) ? $metadata[$id][$key] : ''; }
function bp_activity_update_meta($id, $key, $value) { global $metadata; $metadata[$id][$key] = $value; }
function bp_activity_delete_meta($id, $key) { global $metadata; unset($metadata[$id][$key]); }
function wp_strip_all_tags($value) { return strip_tags($value); }
function esc_url_raw($value, $protocols = null) { return preg_match('#^https?://#', $value) ? $value : ''; }
function wp_http_validate_url($url) { return preg_match('#^https?://#', $url); }
function esc_html($value) { return htmlspecialchars($value, ENT_QUOTES, 'UTF-8'); }
function wp_parse_url($url, $component = -1) { return parse_url($url, $component); }
function wp_trim_words($text, $count, $suffix) { $words = preg_split('/\s+/', $text); return count($words) > $count ? implode(' ', array_slice($words, 0, $count)) . $suffix : $text; }
function home_url() { return 'https://community.example'; }
function is_serialized($value) { return is_string($value) && preg_match('/^(a|s|i|b|O):/', $value); }
function maybe_unserialize($value) { return is_serialized($value) ? unserialize($value, array('allowed_classes' => false)) : $value; }
function get_transient($key) { global $transients; return isset($transients[$key]) ? $transients[$key] : false; }
function set_transient($key, $value, $ttl) { global $transients; $transients[$key] = $value; }
function wp_safe_remote_get($url, $args) { global $remote_html, $remote_calls; $remote_calls++; return array('html' => $remote_html); }
function is_wp_error($value) { return false; }
function wp_remote_retrieve_response_code($response) { return 200; }
function wp_remote_retrieve_header($response, $header) { return 'text/html'; }
function wp_remote_retrieve_body($response) { return $response['html']; }
$snippet_mode = in_array('--snippet', $argv, true);
require __DIR__ . ($snippet_mode ? '/../coral-social-api/cbm-app-link-previews.php' : '/../coral-social-api/includes/class-activity-enhancements.php');
function check($condition, $message) { if (!$condition) throw new RuntimeException($message); }
function activity($id, $url) { return (object) array('id' => $id, 'type' => 'activity_update', 'content' => $url); }

$bridge = $snippet_mode ? new CBM_CoRR_App_Link_Previews() : new Coral_Activity_Enhancements();
$post = activity(1, 'https://article.example/reef');
$bridge->maybe_store_link_preview($post);
$native = unserialize(base64_decode($metadata[1]['url_preview']), array('allowed_classes' => false));
check($native['link'] === $post->content, 'Youzify receives the actual article URL');
check($native['title'] === 'Reef research', 'Youzify receives the article title');
check($native['description'] === 'A reef &amp; its fish', 'Youzify output boundary escapes text');
check($bridge->rest_get_link_preview($post)['description'] === 'A reef & its fish', 'REST retains readable text');

$owned = $metadata[1]['url_preview'];
$website = base64_encode(serialize(array('link' => $post->content, 'title' => 'Website editor title')));
$metadata[1]['url_preview'] = $website;
$post->content = 'https://article.example/another';
$bridge->maybe_store_link_preview($post);
check($metadata[1]['url_preview'] === $website, 'Website edits are never overwritten');
$post->content = '';
$bridge->maybe_store_link_preview($post);
check($metadata[1]['url_preview'] === $website, 'Removing an app URL preserves website-owned metadata');

$post = activity(2, 'https://article.example/challenge');
$remote_html = '<title>Just a moment...</title><form id="challenge-form"></form>';
$bridge->maybe_store_link_preview($post);
check($metadata[2]['_coral_link_preview']['none'] === true, 'Challenge HTML is not a successful preview');
check($bridge->rest_get_link_preview($post)['title'] === 'Link preview unavailable', 'REST exposes the simple fallback');
$native = unserialize(base64_decode($metadata[2]['url_preview']), array('allowed_classes' => false));
check($native['title'] === 'Link preview unavailable', 'Website receives the same fallback');
$metadata[2]['_coral_link_preview']['expires_at'] = time() - 1;
$metadata[2]['_coral_link_preview']['retry_after'] = time() - 1;
$transients = array();
$remote_html = '<title>Recovered reef article</title>';
$bridge->maybe_store_link_preview($post);
check($bridge->rest_get_link_preview($post)['title'] === 'Recovered reef article', 'Same-link edit recovers after failure expires');
$post->content = '';
$bridge->maybe_store_link_preview($post);
check(!isset($metadata[2]['url_preview']), 'Removing an app URL removes its owned Youzify mirror');

$post = activity(3, 'https://article.example/history');
$remote_html = '<title>Just a moment in reef history</title>';
$bridge->maybe_store_link_preview($post);
check($bridge->rest_get_link_preview($post)['title'] === 'Just a moment in reef history', 'Legitimate article titles are preserved');

$metadata[4]['url_preview'] = base64_encode(serialize(array('link' => 'https://article.example/native', 'title' => 'Native Youzify', 'image' => 'https://article.example/fish.jpg', 'use_thumbnail' => 'on')));
$preview = $bridge->rest_get_link_preview(activity(4, 'https://article.example/native'));
check($preview['title'] === 'Native Youzify' && $preview['image'] === '', 'Native previews respect the website image preference');

$legacy = array('url' => 'https://article.example/legacy', 'title' => 'Legacy preview', 'description' => 'Saved by Batch 4', 'image' => '', 'mirrored' => true, 'app_post' => true);
$legacy_mirror = array('url' => $legacy['url'], 'title' => $legacy['title'], 'description' => $legacy['description'], 'image_url' => '', 'attachment_id' => 0);
$metadata[5]['_coral_link_preview'] = $legacy;
$metadata[5]['_link_preview_data'] = $legacy_mirror;
$bridge->maybe_store_link_preview(activity(5, ''));
check(!isset($metadata[5]['_link_preview_data']), 'Removing a URL also removes an unchanged Batch 4 mirror');
check($bridge->rest_get_link_preview(activity(5, '')) === null, 'Removed legacy preview cannot reappear through REST');

$metadata[6]['_coral_link_preview'] = $legacy;
$website_mirror = $legacy_mirror;
$website_mirror['title'] = 'Changed on website';
$metadata[6]['_link_preview_data'] = $website_mirror;
check($bridge->rest_get_link_preview(activity(6, $legacy['url']))['title'] === 'Changed on website', 'Legacy marker does not hide a website edit');
$bridge->maybe_store_link_preview(activity(6, ''));
check($metadata[6]['_link_preview_data'] === $website_mirror, 'Removing a URL preserves a Batch 4 mirror subsequently edited on the website');

$remote_html = '<title>Access denied.</title>';
$bridge->maybe_store_link_preview(activity(7, 'https://article.example/denied'));
check($metadata[7]['_coral_link_preview']['none'] === true, 'Exact access-denied titles are rejected');
$remote_html = '<title>Article</title><meta name="description" content="Just a moment...">';
$bridge->maybe_store_link_preview(activity(8, 'https://article.example/blocked-description'));
check($metadata[8]['_coral_link_preview']['none'] === true, 'Challenge descriptions are also rejected');
echo "ok - activity link preview bridge\n";
