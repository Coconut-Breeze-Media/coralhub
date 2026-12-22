<?php
// Run with php scripts/link-preview.test.php. No WordPress installation or HTTP needed.
define('ABSPATH', __DIR__);
define('REST_REQUEST', true);
define('HOUR_IN_SECONDS', 3600);
define('DAY_IN_SECONDS', 86400);
require __DIR__ . '/../coral-social-api/includes/class-activity-enhancements.php';

function check_preview($condition, $description) {
    if (!$condition) {
        throw new RuntimeException($description);
    }
}
function __($text, $domain) { return $text; }
function register_rest_field($types, $name, $args) {
    foreach ((array) $types as $type) {
        $GLOBALS['fields'][$type][$name] = $args['get_callback'];
    }
}
function add_action(...$args) {}
function add_filter(...$args) {}
function apply_filters($name, $value, ...$args) { return $value; }
function bp_activity_get_meta($id, $key, $single = true) { return $GLOBALS['meta'][$id][$key] ?? ''; }
function bp_activity_update_meta($id, $key, $value) { $GLOBALS['meta'][$id][$key] = $value; }
function bp_activity_delete_meta($id, $key) { unset($GLOBALS['meta'][$id][$key]); }
function is_serialized($s) { return is_string($s) && strpos($s, 'a:') === 0; }
function home_url($path = '') { return 'https://hub.example.org' . $path; }
function wp_parse_url($s, $part) { return parse_url($s, $part); }
function esc_url_raw($url, $protocols = null) { return $url; }
function esc_html($s) { return htmlspecialchars($s, ENT_QUOTES, 'UTF-8'); }
function wp_strip_all_tags($s) { return strip_tags($s); }
function wp_trim_words($s, ...$args) { return $s; }
function get_transient($key) { return false; }
function set_transient(...$args) {}
function wp_safe_remote_get($url, $options) {
    $GLOBALS['requests'][] = $url;
    return $GLOBALS['page'];
}
function is_wp_error($response) { return $response === false; }
function wp_remote_retrieve_response_code($response) { return 200; }
function wp_remote_retrieve_header($response, $key) { return 'text/html'; }
function wp_remote_retrieve_body($response) { return $response; }
function wp_http_validate_url($url) { return preg_match('#^https?://#', $url); }
class WP_Http {
    public static function make_absolute_url($image, $url) {
        return $image[0] === '/' ? 'https://' . parse_url($url, PHP_URL_HOST) . $image : $image;
    }
}

$plugin = new Coral_Activity_Enhancements();
$plugin->register_rest_fields();
check_preview(is_callable($fields['bp_activity']['link_preview']), 'BuddyPress REST schema name');
$page = '<meta property="og:title" content="Reef &amp; sea &lt;b&gt;">'
    . '<meta property="og:image" content="/reef.jpg?a=1&amp;b=2">';
$post = (object) array('id' => 1, 'type' => 'activity_update',
    'content' => '<a href="https://www.example.org/reef">https://www.example.org/reef</a>');
$plugin->maybe_store_link_preview($post);
$encoded = bp_activity_get_meta(1, 'url_preview');
$wall = unserialize(base64_decode($encoded), array('allowed_classes' => false));
check_preview($wall['link'] === 'https://www.example.org/reef', 'website link');
check_preview($wall['image'] === 'https://www.example.org/reef.jpg?a=1&b=2', 'website image');
check_preview($wall['use_thumbnail'] === 'off' && strpos($wall['title'], '<b>') === false, 'wall format and escaping');
check_preview($fields['bp_activity']['link_preview']((array) $post)['image'] === $wall['image'], 'app matches website');
check_preview(count($requests) === 1, 'no second fetch during serialization');

$post->content = 'www.example.org/new';
$post->type = 'activity_status';
$page = '<link rel="image_src" href="/new.jpg">';
$plugin->maybe_store_link_preview($post);
check_preview($plugin->rest_get_link_preview($post)['image'] === 'https://www.example.org/new.jpg', 'edited group link');
$post->content = 'no link';
$plugin->maybe_store_link_preview($post);
check_preview(!bp_activity_get_meta(1, 'url_preview') && !$plugin->rest_get_link_preview($post), 'removed link');

$meta[2]['url_preview'] = $encoded;
$post->id = 2;
check_preview($plugin->rest_get_link_preview($post)['image'] === $wall['image'], 'website-only metadata');
$plugin->maybe_store_link_preview($post);
check_preview($meta[2]['url_preview'] === $encoded, 'preserve an independently created wall card');

$post->id = 3;
$post->content = 'www.example.org/retry';
$post->type = 'activity_photo';
$page = false;
$plugin->maybe_store_link_preview($post);
$count = count($requests);
check_preview($plugin->rest_get_link_preview($post)['title'] === 'Link preview unavailable' && count($requests) === $count, 'failed lookup backoff');
$meta[3]['_coral_link_preview']['expires_at'] = time() - 1;
$page = '<meta itemprop="image" content="https://cdn.example.org/retry.jpg">';
check_preview($plugin->rest_get_link_preview($post)['image'] === 'https://cdn.example.org/retry.jpg', 'retry on next read');
check_preview(!empty($meta[3]['url_preview']), 'retry repairs website too');
$meta[3]['url_preview'] = $encoded;
$post->content = '';
$plugin->maybe_store_link_preview($post);
check_preview($meta[3]['url_preview'] === $encoded, 'preserve website edits');

$post->id = 4;
$post->content = 'https://www.example.org/no-image';
$page = '<title>Text only</title>';
$plugin->maybe_store_link_preview($post);
$preview = $plugin->rest_get_link_preview($post);
check_preview($preview['title'] === 'Text only' && !$preview['image'], 'text-only fallback without placeholder');
$post->id = 5;
$post->type = 'activity_comment';
$plugin->maybe_store_link_preview($post);
check_preview(empty($meta[5]) && !$plugin->rest_get_link_preview($post), 'ignore comments');
$post->type = 'activity_share';
$post->content = 'https://hub.example.org/activity/2/';
$plugin->maybe_store_link_preview($post);
check_preview(empty($meta[5]) && !$plugin->rest_get_link_preview($post), 'no second card on share wrapper');
echo "ok - WordPress and Youzify activity previews\n";
